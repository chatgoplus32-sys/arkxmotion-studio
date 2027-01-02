/**
 * Pembersih watermark video server-side — dipakai worker bulk Affiliate
 * Automation setelah video hasil generate NexaBot diunduh, SEBELUM video
 * disimpan sebagai hasil final (`done`).
 *
 * Jalur (cermin tangga lokal di src/lib/auto-watermark.ts, versi server):
 *   1. Exact Gemini: deteksi plan dari frame sampel memakai mesin yang sama
 *      (@pilio/gemini-watermark-remover — fungsi sinkron + alpha map engine,
 *      keduanya jalan di Node), lalu reverse-alpha-blend diterapkan ke ROI
 *      di SETIAP frame lewat pipeline FFmpeg (decode rawvideo -> transform
 *      -> encode libx264, audio disalin). Ini mengembalikan piksel asli,
 *      bukan tambalan blur.
 *   2. Exact tidak terdeteksi -> fallback seam-area: region katalog Gemini
 *      (kanan-bawah) ditimpa salinan blur dari frame yang sama lewat filter
 *      FFmpeg. Hasilnya tidak selossless exact, tapi watermark tertutup.
 *
 * Kegagalan pembersih TIDAK boleh menggagalkan video yang sudah jadi dan
 * sudah dibayar: pemanggil menangkap error dan menyimpan video asli.
 * Sukses/gagalnya dibedakan lewat `via` di hasil supaya run bisa mencatat
 * mana video yang benar-benar bersih.
 *
 * Mode `geminiKhusus` (semua fitur Omni Flash 1.2 —
 * permintaan Alexander: remover khusus Gemini seperti bot-nya, bersih
 * total, gagal ditandai): sampling rapat (~0,25 detik), reverse-alpha
 * exact + contour repair per frame (shared/geminiContourRepair, sama
 * dengan klien), plan katalog Gemini DIPAKSA bila deteksi miss (hasil
 * generate affiliate memang selalu berwatermark Gemini — miss deteksi
 * bukan bukti bersih), lintasan exact ulang bila verifikasi rapat masih
 * menemukan sisa >= 1 sampel (maks MAKS_LINTASAN_GEMINI_KHUSUS), dan
 * verifikasi akhir rapat. Hanya exact + 0 sisa yang boleh
 * `terverifikasi: true`; seam/blur/sisa/gagal = `terverifikasi: false`
 * + `peringatan` yang diteruskan pemanggil ke UI — bukan klaim bersih.
 */
import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import {
  removeWatermarkFromImageDataSync,
  detectWatermarkConfig,
  calculateWatermarkPosition,
  WatermarkEngine,
} from '@pilio/gemini-watermark-remover'
import { repairDarkOutlineContourROI } from '../../shared/geminiContourRepair.js'

const execFileAsync = promisify(execFile)

export type WatermarkVia = 'gemini-exact' | 'seam-area' | 'none'

export interface CleanVideoResult {
  buffer: Buffer
  applied: boolean
  via: WatermarkVia
  reason?: string
  /** Khusus mode geminiKhusus: true hanya bila exact Gemini selesai DAN
   *  verifikasi akhir rapat menemukan 0 sisa. false = seam/blur/sisa/
   *  gagal — hasil TIDAK boleh diklaim bersih. undefined = mode lain
   *  (tidak diverifikasi rapat). */
  terverifikasi?: boolean
  /** Peringatan siap tampil (awalan 'Peringatan: watermark' — awalan ini
   *  yang mengecualikan varian dari download massal & label bersih UI)
   *  bila terverifikasi === false. */
  peringatan?: string
}

/** Awalan peringatan watermark yang dikenali UI/download massal. */
export const AWALAN_PERINGATAN_WATERMARK = 'Peringatan: watermark'

export function peringatanWatermarkBelumBersih(detail?: string): string {
  return `${AWALAN_PERINGATAN_WATERMARK} belum terverifikasi bersih total${detail ? ` (${detail})` : ''} — periksa pojok kanan-bawah sebelum diunggah/diunduh.`
}

/**
 * Gerbang keras hasil Omni Flash 1.2 (Affiliate Automation single+bulk,
 * samakan Animasi/Drama Cina): HANYA exact Gemini yang terverifikasi
 * frame hasil yang boleh disimpan/ditandai selesai. Seam/blur
 * (`seam-area`), exact sisa (`terverifikasi:false`), applied=false, dan
 * hasil tanpa bukti verifikasi (`terverifikasi:undefined`) semuanya
 * GAGAL gerbang — pemanggil wajib retry finishing / gagal jelas, bukan
 * menyimpan video berwatermark dengan peringatan.
 */
export function watermarkExactTerverifikasi(
  hasil: { applied?: boolean; via?: string; terverifikasi?: boolean } | null | undefined,
): boolean {
  return !!hasil && hasil.applied && hasil.via === 'gemini-exact' && hasil.terverifikasi === true
}

/**
 * Dimensi TAMPIL video: stream berkode landscape + metadata rotasi
 * ±90° tampil portrait (dan sebaliknya). FFmpeg meng-autorotate frame
 * saat decode/filter, jadi semua koordinat plan/crop/overlay cleaner
 * harus memakai dimensi tampil — probe yang mengabaikan rotasi membuat
 * deteksi plan dan ROI exact meleset dari sparkle yang terlihat user.
 */
export function dimensiTampilWatermark(
  width: number,
  height: number,
  rotation: number | null | undefined,
): { width: number; height: number } {
  const r = Math.abs(Math.round(Number(rotation) || 0)) % 180
  return r === 90 ? { width: height, height: width } : { width, height }
}

export interface FramePlan {
  x: number
  y: number
  width: number
  height: number
  alphaMap: Float32Array
  alphaGain: number
  /** Plan berasal dari deteksi skala-lain (mis. 1080p via 720p): setelah
   *  reverse-alpha, area patch diblur lembut bermasker-alpha untuk
   *  menghilangkan sisa outline tepi akibat resampling. */
  blurResidual?: boolean
  /** Radius box-blur residual (default 5, jalur skala-turun lama). */
  blurResidualRadius?: number
  /** Campuran blur residual 0..1 (default 0,95 jalur lama). Jalur
   *  rapi Omni memakai radius 3 campuran 0,7: outline diamond tipis
   *  hilang di mata tanpa mengoles tekstur ROI (job candi #2393). */
  blurResidualMix?: number
  /** Skala gain adaptif per frame (upaya varian bila upaya pertama
   *  menyisakan sparkle positif / overshoot negatif). */
  gainAdaptifSkala?: number
  /** Inpaint outline siluet sesudah reverse-alpha. Undefined = jalan
   *  (perilaku lama); simulasi per frame mematikannya bila poles itu
   *  terbukti menggambar patch diamond di latar bertekstur. */
  polesOutline?: boolean
  /** Inpaint outline versi kuat (ambang residu gelap lebih rendah,
   *  campuran lebih besar) — dipilih simulasi bila outline gelap
   *  tipis masih terlihat mata walau metrik lama lolos (lengan kulit
   *  mulus + daun gelap, video pangeran candi 2 Jan 2027: residu
   *  tepi -3,5..-7,9 lolos gerbang <=8 tapi outline jelas). */
  polesKuat?: boolean
  /** Contour repair sesudah reverse-alpha. Undefined = jalan
   *  (perilaku lama); simulasi per frame kini ikut mensimulasikan
   *  langkah ini dan mematikannya bila terbukti memperburuk. */
  polesContour?: boolean
  /** Putaran inpaint kuat + contour (default 1). Dua putaran
   *  menipiskan sisa outline di latar mulus (kulit sintetis
   *  mismatch 0,94: MAE ROI 0,82 -> 0,73, residu tepi
   *  -0,74 -> -0,56); dipilih simulasi, bukan selalu. */
  polesPutaran?: number
}

// Konstanta identik dengan applyReverseAlphaToRegion di
// src/lib/gemini-watermark.ts (Reverse Alpha Blending):
// original = (watermarked - alpha * logo) / (1 - alpha)
const ALPHA_NOISE_FLOOR = 3 / 255
const ALPHA_THRESHOLD = 0.002
const MAX_ALPHA = 0.99
const BATAS_PROSES_MS = 10 * 60 * 1000

/**
 * Preset/CRF encode hasil bersih. Superfast CRF 19 dipilih dari benchmark
 * file nyata job #2388 di server #200 (30 Des 2026, 720x1280 15 detik):
 * encode 2,5 detik (ultrafast CRF 18: 2,0 detik) tetapi file 17,8MB vs
 * 35,2MB — separuhnya. File ultrafast 39MB membuat upload R2 melewati
 * timeout simpan 15 detik lalu jatuh ke disk (simpan job #2388 = 16,5
 * detik), jadi total finalisasi justru lebih lambat. PSNR superfast
 * CRF 19 terhadap file ultrafast CRF 18 = 42,3 dB (beda tak terlihat).
 * Semua encode juga +faststart supaya tahap simpan tidak remux ulang.
 * Threads x264 4 (benchmark file mentah job #2393 di server 15 vCPU:
 * encode 5,7 dtk threads 2 -> 3,6 dtk threads 4, ukuran file sama).
 * Bisa ditimpa env bila perlu.
 */
const PRESET_ENCODE = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']
  .includes(String(process.env.WM_X264_PRESET || '')) ? String(process.env.WM_X264_PRESET) : 'superfast'
const CRF_ENCODE = (() => {
  const n = Number(process.env.WM_X264_CRF)
  return Number.isFinite(n) && n >= 10 && n <= 30 ? String(Math.round(n)) : '19'
})()

/**
 * Terapkan reverse-alpha ke ROI satu frame penuh (RGBA) secara in-place.
 * `frame` adalah buffer satu frame selebar `frameWidth` piksel.
 * Paritas dengan applyReverseAlphaToRegion di frontend — dijaga test.
 */
export function applyReverseAlphaToFrame(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): void {
  const { x, y, width, height, alphaMap, alphaGain } = plan
  if (alphaMap.length !== width * height) return
  // Piksel yang hasil restore-nya negatif/nyaris-0 sebelum clamp: di
  // latar nyaris hitam (jubah gelap) alpha efektif sedikit berlebih +
  // noise kompresi membuat inti diamond clamp ke 0 (diamond hitam
  // terlihat). Piksel seperti itu ditambal dari tetangga non-clamp di
  // bawah, bukan dibiarkan hitam — latar terang praktis tidak kena.
  const clampMask = new Uint8Array(width * height)
  let jumlahClamp = 0
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const i = py * width + px
      const rawAlpha = alphaMap[i]
      const magnitude = Math.abs(rawAlpha)
      const logoValue = rawAlpha < 0 ? 0 : 255
      const signalAlpha = Math.max(0, magnitude - ALPHA_NOISE_FLOOR) * alphaGain
      if (signalAlpha < ALPHA_THRESHOLD) continue
      const alpha = Math.min(magnitude * alphaGain, MAX_ALPHA)
      const oneMinusAlpha = 1 - alpha
      const idx = ((y + py) * frameWidth + (x + px)) * 4
      let clampPiksel = false
      for (let c = 0; c < 3; c++) {
        const original = (frame[idx + c] - alpha * logoValue) / oneMinusAlpha
        // <0 jelas clamp; nyaris-0 pada alpha kuat juga hampir pasti
        // overshoot (inti diamond hitam di objek gelap sesudah encode).
        if (original < 0 || (original < 12 && alpha >= 0.3)) clampPiksel = true
        frame[idx + c] = Math.max(0, Math.min(255, Math.round(original)))
      }
      if (clampPiksel) { clampMask[i] = 1; jumlahClamp++ }
    }
  }
  if (jumlahClamp > 0) {
    // Isi berlapis dari tepi: piksel clamp yang punya tetangga terisi
    // (di frame penuh, termasuk luar ROI) diisi rata-rata tetangga terisi.
    const frameHeight = Math.floor(frame.length / 4 / frameWidth)
    const terisi = (px: number, py: number): boolean => {
      if (px < 0 || py < 0 || px >= width || py >= height) return true
      return clampMask[py * width + px] === 0
    }
    let sisa = jumlahClamp
    for (let putaran = 0; putaran < Math.max(width, height) + 2 && sisa > 0; putaran++) {
      const baru: number[] = []
      for (let py = 0; py < height; py++) {
        for (let px = 0; px < width; px++) {
          const i = py * width + px
          if (!clampMask[i]) continue
          let r = 0, g = 0, b = 0, n = 0
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const qx = px + dx, qy = py + dy
            if (!terisi(qx, qy)) continue
            const gx = x + qx, gy = y + qy
            if (gx < 0 || gy < 0 || gx >= frameWidth || gy >= frameHeight) continue
            const si = (gy * frameWidth + gx) * 4
            r += frame[si]; g += frame[si + 1]; b += frame[si + 2]; n++
          }
          if (!n) continue
          const idx = ((y + py) * frameWidth + (x + px)) * 4
          frame[idx] = Math.round(r / n)
          frame[idx + 1] = Math.round(g / n)
          frame[idx + 2] = Math.round(b / n)
          baru.push(i)
        }
      }
      if (!baru.length) break
      for (const i of baru) { clampMask[i] = 0; sisa-- }
    }
  }

  if (plan.blurResidual) {
    // Blur residual bermasker: salin ROI, box-blur radius 5, lalu campur
    // hanya pada piksel yang penopeng alpha-nya (didilasi 2px) berarti.
    const frameHeight = Math.floor(frame.length / 4 / frameWidth)
    const src = frame.slice()
    const R = plan.blurResidualRadius ?? 5
    const mix = plan.blurResidualMix ?? 0.95
    const punyaAlpha = (px: number, py: number) => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const qx = px + dx, qy = py + dy
        if (qx >= 0 && qx < width && qy >= 0 && qy < height && Math.abs(alphaMap[qy * width + qx]) > 0.02) return true
      }
      return false
    }
    for (let py = 0; py < height; py++) {
      for (let px = 0; px < width; px++) {
        if (!punyaAlpha(px, py)) continue
        const gx = x + px, gy = y + py
        let r = 0, g = 0, b = 0, n = 0
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
          const qx = gx + dx, qy = gy + dy
          if (qx < 0 || qx >= frameWidth || qy < 0 || qy >= frameHeight) continue
          const si = (qy * frameWidth + qx) * 4
          r += src[si]; g += src[si + 1]; b += src[si + 2]; n++
        }
        if (!n) continue
        const di = (gy * frameWidth + gx) * 4
        frame[di] = Math.round((r / n) * mix + src[di] * (1 - mix))
        frame[di + 1] = Math.round((g / n) * mix + src[di + 1] * (1 - mix))
        frame[di + 2] = Math.round((b / n) * mix + src[di + 2] * (1 - mix))
      }
    }
  }
}

/**
 * Contour repair per frame (mode geminiKhusus): sesudah reverse-alpha,
 * sisa garis kontur gelap di ROI plan dibersihkan dengan implementasi
 * yang sama persis dengan klien (shared/geminiContourRepair). ROI
 * diekstrak ke buffer persegi seukuran plan, direpair in-place, lalu
 * ditulis balik. Self-gating di dalam repair: tanpa residu bermakna
 * frame tidak diubah.
 */
export function repairContourPadaFrame(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): boolean {
  const { x, y, width, height, alphaMap } = plan
  if (width !== height || alphaMap.length !== width * height) return false
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  if (x < 0 || y < 0 || x + width > frameWidth || y + height > frameHeight) return false
  const roi = new Uint8ClampedArray(width * height * 4)
  for (let py = 0; py < height; py++) {
    const src = ((y + py) * frameWidth + x) * 4
    roi.set(frame.subarray(src, src + width * 4), py * width * 4)
  }
  if (!repairDarkOutlineContourROI({ width, height, data: roi }, alphaMap)) return false
  for (let py = 0; py < height; py++) {
    const dst = ((y + py) * frameWidth + x) * 4
    frame.set(roi.subarray(py * width * 4, (py + 1) * width * 4), dst)
  }
  return true
}

/**
 * Inpaint outline siluet per frame: reverse-alpha menyisakan outline
 * diamond tipis TERANG di latar gelap/tekstur (Dracin batch 44 scene 2
 * t=7 kain gelap: tepi hasil 22-27 vs latar 10-14, skor sisa 3 ring 5
 * tetap lolos karena residu bertanda saling meniadakan). Alpha map
 * katalog lebih tajam/kecil dari sparkle ter-encode, jadi piksel dekat
 * siluet (alpha tinggi sekalipun) kurang terkoreksi; menaikkan gain
 * global justru membuat diamond hitam, blur residual lebih kuat
 * mengoles tekstur (candi rumput). Di sini hanya piksel dalam support
 * (+ring luar 2px) yang dekat siluet (<=ukuran/12 px dari luar
 * support) DAN luminansinya menyimpang dari prediksi latar eksterior
 * H+V (residu >3 terang / <-7 gelap) yang dicampur ke prediksi latar
 * per kanal (0,92/0,75). Terukur frame mentah batch 44 scene 2:
 * residu tepi 3,23 -> -0,03, outline hilang di crop; frame terang
 * batch 44 scene 3 dan candi rumput tidak muncul artefak grid/patch.
 * Mask siluet di-cache per alphaMap supaya biaya per frame kecil.
 */
interface MaskSiluet {
  /** Koordinat relatif plan (px,py) piksel kandidat, py/px bisa -2..w+1. */
  piksel: Int16Array
  kiriBaris: Int16Array
  kananBaris: Int16Array
  atasKolom: Int16Array
  bawahKolom: Int16Array
}
const maskSiluetCache = new WeakMap<Float32Array, MaskSiluet | null>()

function buatMaskSiluet(plan: FramePlan): MaskSiluet | null {
  const cached = maskSiluetCache.get(plan.alphaMap)
  if (cached !== undefined) return cached
  const { width: w, height: h, alphaMap } = plan
  let hasil: MaskSiluet | null = null
  if (w === h && alphaMap.length === w * h) {
    const jarak = Math.max(3, Math.round(w / 12))
    const kiriBaris = new Int16Array(h).fill(-1)
    const kananBaris = new Int16Array(h).fill(-1)
    const atasKolom = new Int16Array(w).fill(-1)
    const bawahKolom = new Int16Array(w).fill(-1)
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        if (Math.abs(alphaMap[py * w + px]) > 0.02) {
          if (kiriBaris[py] < 0) kiriBaris[py] = px
          kananBaris[py] = px
          if (atasKolom[px] < 0) atasKolom[px] = py
          bawahKolom[px] = py
        }
      }
    }
    const daftar: number[] = []
    for (let py = -2; py < h + 2; py++) {
      for (let px = -2; px < w + 2; px++) {
        const a = px >= 0 && px < w && py >= 0 && py < h ? alphaMap[py * w + px] : 0
        if (a >= 0.52) continue
        let dalam = a > 0.02
        if (!dalam) {
          for (let dy = -2; dy <= 2 && !dalam; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const qx = px + dx, qy = py + dy
              if (qx >= 0 && qx < w && qy >= 0 && qy < h && alphaMap[qy * w + qx] > 0.02) { dalam = true; break }
            }
          }
        }
        if (!dalam) continue
        let dekatSiluet = false
        for (let dy = -jarak; dy <= jarak && !dekatSiluet; dy++) {
          for (let dx = -jarak; dx <= jarak; dx++) {
            const qx = px + dx, qy = py + dy
            const qa = qx >= 0 && qx < w && qy >= 0 && qy < h ? alphaMap[qy * w + qx] : 0
            if (qa <= 0.02) { dekatSiluet = true; break }
          }
        }
        if (dekatSiluet) daftar.push(px, py)
      }
    }
    hasil = { piksel: Int16Array.from(daftar), kiriBaris, kananBaris, atasKolom, bawahKolom }
  }
  maskSiluetCache.set(plan.alphaMap, hasil)
  return hasil
}

export function inpaintOutlineSiluetPadaFrame(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
  kuat = false,
): number {
  const { x, y, width: w, height: h } = plan
  const mask = buatMaskSiluet(plan)
  if (!mask) return 0
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  // Salin wilayah ROI + margin sampel eksterior saja, bukan frame penuh.
  const mx0 = Math.max(0, x - 12), my0 = Math.max(0, y - 12)
  const mx1 = Math.min(frameWidth, x + w + 12), my1 = Math.min(frameHeight, y + h + 12)
  if (mx1 <= mx0 || my1 <= my0) return 0
  const mw = mx1 - mx0
  const src = new Uint8Array(mw * (my1 - my0) * 4)
  for (let gy = my0; gy < my1; gy++) {
    src.set(frame.subarray((gy * frameWidth + mx0) * 4, (gy * frameWidth + mx1) * 4), (gy - my0) * mw * 4)
  }
  const px = (gx: number, gy: number, c: number): number => {
    const cx = Math.max(mx0, Math.min(mx1 - 1, gx))
    const cy = Math.max(my0, Math.min(my1 - 1, gy))
    return src[((cy - my0) * mw + (cx - mx0)) * 4 + c]
  }
  let diubah = 0
  for (let i = 0; i < mask.piksel.length; i += 2) {
    const pxx = mask.piksel[i], py = mask.piksel[i + 1]
    const gx = x + pxx, gy = y + py
    if (gx < 0 || gy < 0 || gx >= frameWidth || gy >= frameHeight) continue
    const ry = Math.max(0, Math.min(h - 1, py))
    const rx = Math.max(0, Math.min(w - 1, pxx))
    const kiri = mask.kiriBaris[ry], kanan = mask.kananBaris[ry]
    const atas = mask.atasKolom[rx], bawah = mask.bawahKolom[rx]
    if (kiri < 0 || atas < 0) continue
    const fh = kanan > kiri ? Math.max(0, Math.min(1, (pxx - kiri) / (kanan - kiri))) : 0.5
    const fv = bawah > atas ? Math.max(0, Math.min(1, (py - atas) / (bawah - atas))) : 0.5
    let residu = 0
    const bg = [0, 0, 0]
    for (let c = 0; c < 3; c++) {
      bg[c] = ((px(x + kiri - 4, gy, c) * (1 - fh) + px(x + kanan + 4, gy, c) * fh)
        + (px(gx, y + atas - 4, c) * (1 - fv) + px(gx, y + bawah + 4, c) * fv)) / 2
      residu += px(gx, gy, c) - bg[c]
    }
    residu /= 3
    // Versi kuat: outline gelap tipis residu -3..-7 di latar mulus
    // (kulit lengan) terlihat mata tapi di bawah ambang lama -7,
    // jadi tidak pernah ditambal. Simulasi per frame yang memilih
    // versi ini hanya bila biaya bayangnya terbukti lebih kecil.
    const mix = kuat
      ? (residu > 2 ? 0.8 : residu < -3 ? 0.65 : 0)
      : (residu > 3 ? 0.92 : residu < -7 ? 0.75 : 0)
    if (!mix) continue
    const di = (gy * frameWidth + gx) * 4
    for (let c = 0; c < 3; c++) {
      frame[di + c] = Math.round(px(gx, gy, c) * (1 - mix) + bg[c] * mix)
    }
    diubah++
  }
  return diubah
}

let enginePromise: Promise<WatermarkEngine> | null = null
function getEngine(): Promise<WatermarkEngine> {
  if (!enginePromise) {
    enginePromise = WatermarkEngine.create().catch((e) => {
      enginePromise = null
      throw e
    })
  }
  return enginePromise
}

const alphaMapCache = new Map<string, Promise<Float32Array>>()

/** Cermin resolveAlphaMap di src/lib/gemini-watermark.ts. */
async function resolveAlphaMap(
  size: number | null,
  variant: string | undefined,
): Promise<Float32Array | null> {
  if (!size) return null
  if (variant === 'v2') return null
  const getMap = (key: number | string) => {
    const k = String(key)
    let p = alphaMapCache.get(k)
    if (!p) {
      p = (getEngine() as Promise<{ getAlphaMap(k: number | string): Promise<Float32Array> }>)
        .then((e) => e.getAlphaMap(key))
      alphaMapCache.set(k, p)
    }
    return p
  }
  if (variant === '20260520' && size === 96) return getMap('96-20260520')
  if (variant === 'outline-light') return getMap('96-outline-light')
  if (variant === 'outline-dark') return getMap('96-outline-dark')
  if (size === 48 || size === 96) return getMap(size)
  // Watermark yang ikut ter-zoom/pan (mis. gambar scene Shorts Studio kena
  // Ken Burns/parallax) terdeteksi pada ukuran non-katalog (40, 53, 106…).
  // Dulu plan seperti ini dibuang dan watermark lolos; sekarang alpha map
  // katalog terdekat di-resample ke ukuran terdeteksi.
  if (size < 24 || size > 192) return null
  const dasar = size < 72 ? 48 : 96
  const map = await getMap(dasar)
  return resampleAlphaBilinear(map, dasar, dasar, size, size)
}

/**
 * Lebar target deteksi skala-turun: SISI PENDEK frame jadi 720, bukan
 * lebarnya. Insiden dracin 28 Des 2026 07:37 WIB: scene landscape
 * 1920x1080 diturunkan ke lebar 720 (720x405), sparkle katalog 96px
 * menyusut jadi 36px di bawah katalog detektor 48px, plan hasil skala
 * balik meleset (sintetis: 93@(1763,923), ring sisa 14,1 > ambang
 * landscape 12) sehingga exact gagal verifikasi dan pojok ditutup
 * blur. Portrait 1080x1920 tidak kena karena lebarnya memang sisi
 * pendek. Sisi pendek 720 membuat landscape terdeteksi di 1280x720
 * persis seperti portrait di 720x1280 (sintetis: plan 98@(1760,920),
 * ring sisa 8,3, sisa katalog 3,9). Null = frame sudah <=720p sisi
 * pendeknya, deteksi frame penuh saja.
 */
export function lebarTargetDeteksiSkalaWatermark(width: number, height: number): number | null {
  const sisiPendek = Math.min(width, height)
  if (!(sisiPendek > 760)) return null
  return Math.round((width * 720) / sisiPendek)
}

/**
 * Plan hasil deteksi skala-turun yang geometrinya sudah dekat katalog
 * (<=8px posisi+ukuran) di-snap ke geometri+alpha katalog persis:
 * alpha resample 98->96 menyisakan ring outline yang gagal ambang
 * landscape, sedangkan alpha katalog native bersih (sintetis sisa
 * katalog -0,8, ring 0,2). Plan yang jauh dari katalog (sparkle nyata
 * 76@(862,1702) portrait, katalog 96@(920,1760)) TIDAK disentuh.
 * alphaGain detektor dipertahankan.
 */
export function snapPlanKeKatalogWatermark(plan: FramePlan, katalog: FramePlan | null): FramePlan {
  if (!katalog) return plan
  if (
    Math.abs(plan.x - katalog.x) <= 8 &&
    Math.abs(plan.y - katalog.y) <= 8 &&
    Math.abs(plan.width - katalog.width) <= 8
  ) {
    return { ...katalog, alphaGain: plan.alphaGain }
  }
  return plan
}

/** Turunkan frame ke lebar target (nearest-neighbour) untuk deteksi skala lain. */
function turunkanFrame(rgba: Uint8Array, width: number, height: number, targetW: number): { data: Uint8ClampedArray; width: number; height: number } {
  const scale = targetW / width
  const nw = Math.max(2, Math.round(width * scale))
  const nh = Math.max(2, Math.round(height * scale))
  const out = new Uint8ClampedArray(nw * nh * 4)
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(height - 1, Math.floor(y / scale))
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale))
      const si = (sy * width + sx) * 4
      const di = (y * nw + x) * 4
      out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = rgba[si + 3]
    }
  }
  return { data: out, width: nw, height: nh }
}

/** Resample peta alpha (bilinear) dari ukuran deteksi ke ukuran patch asli. */
export function resampleAlphaBilinear(map: Float32Array, pw: number, ph: number, nw: number, nh: number): Float32Array {
  const out = new Float32Array(nw * nh)
  if (pw <= 0 || ph <= 0 || nw <= 0 || nh <= 0) return out
  for (let y = 0; y < nh; y++) {
    const fy = nw > 0 ? ((y + 0.5) * ph) / nh - 0.5 : 0
    const y0 = Math.max(0, Math.floor(fy)), y1 = Math.min(ph - 1, y0 + 1), ty = Math.min(1, Math.max(0, fy - y0))
    for (let x = 0; x < nw; x++) {
      const fx = ((x + 0.5) * pw) / nw - 0.5
      const x0 = Math.max(0, Math.floor(fx)), x1 = Math.min(pw - 1, x0 + 1), tx = Math.min(1, Math.max(0, fx - x0))
      const v00 = map[y0 * pw + x0], v10 = map[y0 * pw + x1], v01 = map[y1 * pw + x0], v11 = map[y1 * pw + x1]
      out[y * nw + x] = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty
    }
  }
  return out
}

/** Buat plan exact dari satu frame RGBA, atau null bila tidak terdeteksi. */
export async function buatPlanDariFrame(
  width: number,
  height: number,
  rgba: Uint8Array,
  opts: { hanyaCrop?: boolean; framePenuh?: boolean } = {},
): Promise<FramePlan | null> {
  const cobaDeteksi = async (w: number, h: number, data: Uint8ClampedArray): Promise<FramePlan | null> => {
    const frame = { width: w, height: h, data }
    const result = removeWatermarkFromImageDataSync(frame as any)
    const meta: any = result.meta
    if (!meta?.applied || !meta.position || !meta.size) return null
    const variant = meta.config?.alphaVariant as string | undefined
    const alphaMap = await resolveAlphaMap(meta.size, variant)
    if (!alphaMap) return null
    const { x, y, width: pw, height: ph } = meta.position
    if (
      alphaMap.length !== pw * ph ||
      x < 0 || y < 0 ||
      x + pw > w ||
      y + ph > h
    ) {
      return null
    }
    const alphaGain = Number.isFinite(meta.alphaGain) && meta.alphaGain > 0 ? meta.alphaGain : 1
    return { x, y, width: pw, height: ph, alphaMap, alphaGain }
  }

  // Watermark Gemini selalu di kuadran kanan-bawah: deteksi pada crop
  // setengah frame itu dulu (terbukti posisi/ukuran sama persis di
  // 720x1280 & 1080x1920, ~3-6x lebih cepat — penting untuk sampling
  // rapat geminiKhusus 61 titik agar tidak memblokir event loop
  // bermenit-menit). Miss di crop -> deteksi frame penuh seperti lama.
  // framePenuh = persis menu Watermark Remover (createGeminiFramePlan
  // mendeteksi frame utuh). Crop setengah frame mengubah konfigurasi
  // katalog detektor: pada 1080x1920 crop 540x960 menghasilkan plan
  // gain 0,1 / posisi meleset sehingga sparkle putih tetap utuh atau
  // reverse-alpha menghitamkan posisi salah (insiden Drama Cina
  // 27 Des 2026, terbukti frame gabungan 90 detik). Pada 720x1280
  // crop kebetulan cocok katalog sehingga Affiliate tampak bersih.
  if (!opts.framePenuh && width >= 320 && height >= 320) {
    const cw = Math.floor(width / 2)
    const ch = Math.floor(height / 2)
    const ox = width - cw
    const oy = height - ch
    const crop = new Uint8ClampedArray(cw * ch * 4)
    for (let y = 0; y < ch; y++) {
      crop.set(rgba.subarray(((oy + y) * width + ox) * 4, ((oy + y) * width + ox + cw) * 4), y * cw * 4)
    }
    const planCrop = await cobaDeteksi(cw, ch, crop).catch(() => null)
    if (planCrop) return { ...planCrop, x: planCrop.x + ox, y: planCrop.y + oy }
    // Mode sampel rapat (61 titik x lintasan verifikasi): detektor
    // sinkron memblokir event loop ~0,8-1,2 dtk per panggilan
    // (terukur); fallback frame penuh + downscale menggandakan
    // blokir per sampel. Katalog posisi run tetap jaring pengaman.
    if (opts.hanyaCrop) return null
  }

  const langsung = await cobaDeteksi(width, height, new Uint8ClampedArray(rgba))
  if (langsung) return langsung

  // Detektor exact hanya mengenal pola ukuran tertentu (48/96); pada frame
  // 1080p patch watermark diskalakan sehingga deteksi/formatnya meleset dan
  // plan kosong (fallback blur pun sering luput). Turunkan frame ke lebar
  // 720 — resolusi yang terbukti terdeteksi — lalu skalakan kembali
  // geometri + peta alpha-nya ke ukuran asli (resolusi 1080p).
  // Sisi pendek yang jadi 720 (landscape 1920x1080 -> 1280x720, bukan
  // 720x405 yang membuat plan skala meleset; lihat helper di atas).
  const targetSkala = lebarTargetDeteksiSkalaWatermark(width, height)
  if (!opts.framePenuh && targetSkala) {
    try {
      const kecil = turunkanFrame(rgba, width, height, targetSkala)
      const planKecil = await cobaDeteksi(kecil.width, kecil.height, kecil.data)
      if (planKecil) {
        const sx = width / kecil.width
        const sy = height / kecil.height
        const x = Math.round(planKecil.x * sx)
        const y = Math.round(planKecil.y * sy)
        const pw = Math.max(2, Math.round(planKecil.width * sx))
        const ph = Math.max(2, Math.round(planKecil.height * sy))
        if (x >= 0 && y >= 0 && x + pw <= width && y + ph <= height) {
          return {
            x, y, width: pw, height: ph,
            alphaMap: resampleAlphaBilinear(planKecil.alphaMap, planKecil.width, planKecil.height, pw, ph),
            alphaGain: planKecil.alphaGain,
            blurResidual: true,
          }
        }
      }
    } catch { /* deteksi skala turun hanya jalur tambahan */ }
  }
  return null
}

/**
 * Plan katalog Gemini paksa (mode geminiKhusus bila deteksi miss di semua
 * sampel rapat): posisi+ukuran+alpha katalog untuk resolusi frame ini,
 * persis tempat watermark Gemini ditempel. Hasil generate affiliate
 * memang selalu berwatermark, jadi miss deteksi diperlakukan sebagai
 * detektor yang luput — bukan video bersih yang dibiarkan.
 */
export async function buatPlanKatalogGemini(
  width: number,
  height: number,
): Promise<FramePlan | null> {
  try {
    const cfg = detectWatermarkConfig(width, height)
    const pos = calculateWatermarkPosition(width, height, cfg)
    const alphaMap = await resolveAlphaMap((cfg as any).logoSize, (cfg as any).alphaVariant)
    if (!alphaMap || alphaMap.length !== pos.width * pos.height) return null
    if (pos.x < 0 || pos.y < 0 || pos.x + pos.width > width || pos.y + pos.height > height) return null
    return { x: pos.x, y: pos.y, width: pos.width, height: pos.height, alphaMap, alphaGain: 1 }
  } catch {
    return null
  }
}

/**
 * Skor template sparkle pada satu plan: selisih luminansi rata-rata
 * piksel ber-alpha tinggi (isi logo putih) terhadap piksel ber-alpha
 * ~0 di kotak yang sama (latar sudut kotak). Bukti frame Drama Cina
 * 1080x1920 27 Des 2026: plan benar 76@(862,1702) skor +44..+72,
 * kandidat detektor salah 96@(804,1644) skor -53..+10, scene bersih
 * ~0, diamond hitam hasil reverse-alpha posisi salah negatif besar.
 * Detektor kadang memilih kandidat varian 20260520 yang salah
 * tergantung latar; skor ini yang membedakan plan nyata dari palsu.
 */
export function skorTemplatePlanWatermark(
  rgba: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): number {
  const { x, y, width, height, alphaMap } = plan
  if (alphaMap.length !== width * height) return -Infinity
  let jumlahDalam = 0
  let nDalam = 0
  let jumlahLuar = 0
  let nLuar = 0
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const a = alphaMap[py * width + px]
      const idx = ((y + py) * frameWidth + (x + px)) * 4
      if (idx < 0 || idx + 2 >= rgba.length) continue
      const lum = (rgba[idx] + rgba[idx + 1] + rgba[idx + 2]) / 3
      if (a > 0.25) { jumlahDalam += lum; nDalam++ }
      else if (Math.abs(a) < 0.02) { jumlahLuar += lum; nLuar++ }
    }
  }
  if (nDalam < 20 || nLuar < 20) return -Infinity
  return jumlahDalam / nDalam - jumlahLuar / nLuar
}

/**
 * Metrik outline ring: selisih luminansi terbesar pita tepi diamond
 * (alpha 0,03-0,3) terhadap inti (alpha>0,5) dan ring luar kotak.
 * Hasil exact yang benar keduanya hampir sama; outline gelap sisa
 * (plan meleset/overshoot) atau crescent putih sisa membuat tepi
 * menyimpang jauh. Terukur: hasil bersih portrait ~15, sisa landscape
 * batch Dracin live ~27-32, mentah portrait ~49.
 */
export function skorOutlineRingPlanWatermark(
  rgba: Uint8Array,
  frameWidth: number,
  frameHeight: number,
  plan: FramePlan,
): number {
  const { x, y, width, height, alphaMap } = plan
  if (alphaMap.length !== width * height) return -Infinity
  const lum = (px: number, py: number): number => {
    const idx = (py * frameWidth + px) * 4
    return (rgba[idx] + rgba[idx + 1] + rgba[idx + 2]) / 3
  }
  let jDalam = 0, nDalam = 0, jTepi = 0, nTepi = 0
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const gx = x + px, gy = y + py
      if (gx < 0 || gy < 0 || gx >= frameWidth || gy >= frameHeight) continue
      const a = alphaMap[py * width + px]
      const v = lum(gx, gy)
      if (a > 0.5) { jDalam += v; nDalam++ }
      else if (a > 0.03 && a <= 0.3) { jTepi += v; nTepi++ }
    }
  }
  let jLuar = 0, nLuar = 0
  for (let py = Math.max(0, y - 24); py < Math.min(frameHeight, y + height + 24); py++) {
    for (let px = Math.max(0, x - 24); px < Math.min(frameWidth, x + width + 24); px++) {
      if (px >= x && px < x + width && py >= y && py < y + height) continue
      jLuar += lum(px, py); nLuar++
    }
  }
  if (!nDalam || !nTepi || !nLuar) return -Infinity
  const dalam = jDalam / nDalam
  const tepi = jTepi / nTepi
  const luar = jLuar / nLuar
  return Math.max(dalam - tepi, tepi - dalam, luar - tepi, tepi - luar)
}

/**
 * Residu outline terhadap prediksi latar eksterior (interpolasi
 * horizontal+vertikal dari piksel tepat di luar support alpha):
 * rata-rata bertanda (luminansi - prediksi latar) pada pita tepi
 * (alpha 0,03-0,3) dan inti (alpha>0,5). Metrik ring global
 * (dalam/tepi/luar) salah positif pada latar bergradien/tekstur:
 * batch 39 scene 3 batu putih di dalam ROI, alga gelap di luar —
 * hasil exact bersih visual tetap ring 31-39 karena dalam-luar
 * memang beda 30+ secara alami, dan semua upaya exact ditolak lalu
 * jatuh ke blur. Residu eksterior membandingkan tiap piksel dengan
 * latar lokalnya sendiri. Terukur 9 frame batch 39 (simulasi
 * 30 Des 2026): hasil bersih |tepi|<=6,9 dan |inti|<=8,1; mentah
 * tepi>=8,2 inti>=28; overshoot gelap (gain x1,5) inti -15..-39;
 * sisa putih (gain x0,45) inti 16..46. Ambang |tepi|<=8 dan
 * |inti|<=12 memisahkan bersih dari ketiga kegagalan itu.
 */
const batasResiduCache = new WeakMap<Float32Array, {
  kiriBaris: Int16Array; kananBaris: Int16Array
  atasKolom: Int16Array; bawahKolom: Int16Array
}>()

export function skorResiduOutlineWatermark(
  rgba: Uint8Array,
  frameWidth: number,
  frameHeight: number,
  plan: FramePlan,
): { tepi: number; inti: number } {
  const { x, y, width: w, height: h, alphaMap } = plan
  if (alphaMap.length !== w * h) return { tepi: Infinity, inti: Infinity }
  let batas = batasResiduCache.get(alphaMap)
  if (!batas) {
    const kiriBaris = new Int16Array(h).fill(-1)
    const kananBaris = new Int16Array(h).fill(-1)
    const atasKolom = new Int16Array(w).fill(-1)
    const bawahKolom = new Int16Array(w).fill(-1)
    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        if (Math.abs(alphaMap[py * w + px]) > 0.02) {
          if (kiriBaris[py] < 0) kiriBaris[py] = px
          kananBaris[py] = px
          if (atasKolom[px] < 0) atasKolom[px] = py
          bawahKolom[px] = py
        }
      }
    }
    batas = { kiriBaris, kananBaris, atasKolom, bawahKolom }
    batasResiduCache.set(alphaMap, batas)
  }
  const lum = (px: number, py: number): number => {
    const cx = Math.max(0, Math.min(frameWidth - 1, px))
    const cy = Math.max(0, Math.min(frameHeight - 1, py))
    const idx = (cy * frameWidth + cx) * 4
    return (rgba[idx] + rgba[idx + 1] + rgba[idx + 2]) / 3
  }
  let jTepi = 0, nTepi = 0, jInti = 0, nInti = 0
  for (let py = 0; py < h; py++) {
    const kiri = batas.kiriBaris[py]
    const kanan = batas.kananBaris[py]
    if (kiri < 0) continue
    for (let px = kiri; px <= kanan; px++) {
      const a = alphaMap[py * w + px]
      if (!((a > 0.03 && a <= 0.3) || a > 0.5)) continue
      const atas = batas.atasKolom[px]
      const bawah = batas.bawahKolom[px]
      const fh = kanan > kiri ? (px - kiri) / (kanan - kiri) : 0.5
      const fv = bawah > atas ? (py - atas) / (bawah - atas) : 0.5
      const bh = lum(x + kiri - 3, y + py) * (1 - fh) + lum(x + kanan + 3, y + py) * fh
      const bv = lum(x + px, y + atas - 3) * (1 - fv) + lum(x + px, y + bawah + 3) * fv
      const residu = lum(x + px, y + py) - (bh + bv) / 2
      if (a > 0.5) { jInti += residu; nInti++ } else { jTepi += residu; nTepi++ }
    }
  }
  if (!nTepi || !nInti) return { tepi: Infinity, inti: Infinity }
  return { tepi: jTepi / nTepi, inti: jInti / nInti }
}

/** Ambang ring di atasnya hasil exact dinilai masih menyisakan outline. */
export const AMBANG_RING_OUTLINE_WATERMARK = 22

/**
 * Estimasi gain alpha efektif SATU frame via regresi terhadap prediksi
 * latar eksterior. Gain tetap satu angka untuk seluruh video terbukti
 * tidak bisa bersih di semua frame bila latar pojok berubah (batch 39
 * Animasi 30 Des 2026: ayam di rumput gain bersih ~0,87, badan putih
 * ayam gain bersih ~0,55 — gain 0,83 menyisakan diamond gelap di badan
 * putih, gain 0,55 menyisakan sparkle putih di rumput; semua upaya
 * gagal verifikasi dan jatuh ke blur). Latar tiap baris ROI diprediksi
 * interpolasi horizontal dari piksel tepat di luar support alpha, lalu
 * gain = argmin |obs - (bg + gain*alpha*(255-bg))| atas piksel
 * alpha>=0,08. Terukur batch 39 scene 1: gain per frame 0,30-0,87,
 * sisa sesudah exact -7..+3, ring 2-15 (lolos ambang yang sama).
 * Null bila bukti tidak cukup (denominator kecil) — pemanggil memakai
 * gain plan seperti lama.
 */
export interface AnalisisGainRobustWatermark {
  /** Gain efektif tak-terclamp (negatif = overshoot/diamond gelap). */
  gain: number
  /**
   * Fraksi bobot piksel yang rasionya jauh di atas median (>median+0,25):
   * struktur terang asli (garis neon lantai) yang melintasi ROI dan
   * tidak terprediksi interpolasi eksterior. Terukur sintetis 1 Jan
   * 2027: neon melintasi sparkle 0,23-0,30; rumput/batu/latar terang/
   * gelap 0,00. Di atas ambang ini metrik sisa/ring/residu rata-rata
   * salah positif (garis neon itu sendiri terbaca sebagai sisa
   * sparkle: latar bersih tanpa watermark pun sisa +51) dan langkah
   * poles (blur residual/inpaint outline/contour) merusak garisnya.
   */
  outlierPositif: number
}

/** Ambang fraksi outlier penanda struktur terang melintasi ROI. */
export const AMBANG_OUTLIER_STRUKTUR_WATERMARK = 0.1

/**
 * Analisis gain robust satu frame: rasio per piksel
 * r = (obs-bg)/(alpha*(255-bg)) terhadap prediksi latar eksterior
 * H+V, lalu median berbobot d^2 + IRLS trim |r-median|<=0,18.
 * Regresi LS lama salah baca bila garis neon terang melintasi ROI
 * (insiden Omni Flash 1 Jan 2027: gain sejati 0,60 terbaca 0,86-0,90
 * karena kecerahan neon diatribusikan ke alpha sparkle; exact lalu
 * gagal verifikasi dan jatuh ke blur blob). Piksel neon adalah
 * outlier positif minoritas, jadi median+trim memulihkan gain sejati
 * (sintetis: 0,59 vs 0,60; varian gain 0,45/0,85/1,0 terbaca
 * 0,45/0,84/0,99) tanpa mengubah perilaku latar biasa
 * (rumput/terang/gelap/batu selisih <=0,03 dari LS lama).
 */
export function analisisGainRobustWatermark(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): AnalisisGainRobustWatermark | null {
  const { x, y, width: w, height: h, alphaMap } = plan
  if (alphaMap.length !== w * h) return null
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  const lum = (px: number, py: number): number => {
    const idx = (py * frameWidth + px) * 4
    return (frame[idx] + frame[idx + 1] + frame[idx + 2]) / 3
  }
  const rasio: { r: number; bobot: number }[] = []
  for (let py = 0; py < h; py++) {
    const gy = y + py
    if (gy < 0 || gy >= frameHeight) continue
    let kiri = -1
    let kanan = -1
    for (let px = 0; px < w; px++) {
      if (Math.abs(alphaMap[py * w + px]) > 0.02) {
        if (kiri < 0) kiri = px
        kanan = px
      }
    }
    if (kiri < 0) continue
    const gxKiri = x + kiri - 3
    const gxKanan = x + kanan + 3
    if (gxKiri < 0 || gxKanan >= frameWidth) continue
    const bgKiri = lum(gxKiri, gy)
    const bgKanan = lum(gxKanan, gy)
    for (let px = kiri; px <= kanan; px++) {
      const a = alphaMap[py * w + px]
      if (a < 0.08) continue
      const frac = kanan > kiri ? (px - kiri) / (kanan - kiri) : 0.5
      // Prediksi latar dua arah (horizontal + vertikal), sama seperti
      // metrik residu outline. Prediksi horizontal saja meleset pada
      // tekstur batu/rumput drone (job candi #2393: gain berayun
      // 0,44-0,86 antar-frame, outline diamond tipis terlihat mata
      // walau sisa 4 ring 8 lolos verifikasi). Rata-rata H+V
      // menurunkan residu inti p90 5,9 -> 2,0 pada 336 frame mentah
      // job itu, tanpa melonggarkan ambang apa pun.
      let atas = -1
      let bawah = -1
      for (let q = 0; q < h; q++) {
        if (Math.abs(alphaMap[q * w + px]) > 0.02) { if (atas < 0) atas = q; bawah = q }
      }
      const bgH = bgKiri * (1 - frac) + bgKanan * frac
      let bg = bgH
      if (atas >= 0 && y + atas - 3 >= 0 && y + bawah + 3 < frameHeight) {
        const fracV = bawah > atas ? (py - atas) / (bawah - atas) : 0.5
        const bgV = lum(x + px, y + atas - 3) * (1 - fracV) + lum(x + px, y + bawah + 3) * fracV
        bg = (bgH + bgV) / 2
      }
      const d = a * (255 - bg)
      if (d < 5) continue
      rasio.push({ r: (lum(x + px, gy) - bg) / d, bobot: d * d })
    }
  }
  if (rasio.length < 30) return null
  const totalBobot = rasio.reduce((s, p) => s + p.bobot, 0)
  if (!(totalBobot > 1000)) return null
  rasio.sort((p, q) => p.r - q.r)
  let kumulatif = 0
  let median = rasio[rasio.length - 1].r
  for (const p of rasio) {
    kumulatif += p.bobot
    if (kumulatif >= totalBobot / 2) { median = p.r; break }
  }
  let num = 0
  let den = 0
  let bobotOutlier = 0
  for (const p of rasio) {
    if (p.r - median > 0.25) bobotOutlier += p.bobot
    if (Math.abs(p.r - median) > 0.18) continue
    num += p.bobot * p.r
    den += p.bobot
  }
  const gain = den > 0 ? num / den : median
  if (!Number.isFinite(gain)) return null
  return { gain, outlierPositif: bobotOutlier / totalBobot }
}

export function estimasiGainAdaptifFrameWatermark(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): number | null {
  const analisis = analisisGainRobustWatermark(frame, frameWidth, plan)
  if (!analisis) return null
  return Math.max(0.05, Math.min(1.15, analisis.gain))
}

/**
 * Gain sisa robust pada frame HASIL exact: ~0 = sparkle habis,
 * positif besar = sparkle tersisa, negatif besar = overshoot.
 * Terukur sintetis (neon/rumput/terang/gelap/batu): hasil bersih
 * 0,002-0,023, kurang bersih (gain pakai 65% sejati) 0,24-0,27,
 * overshoot (140%) -0,18..-0,38 (latar gelap clamp-fill +0,09).
 * Hanya dipakai sebagai bukti alternatif bila struktur terang
 * melintasi ROI membuat metrik sisa/ring salah positif; tanpa
 * struktur gerbang lama tetap satu-satunya penentu.
 */
export function skorGainSisaRobustWatermark(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): AnalisisGainRobustWatermark | null {
  return analisisGainRobustWatermark(frame, frameWidth, plan)
}

const alphaLembutCache = new WeakMap<Float32Array, Float32Array>()

/**
 * Alpha map dilembutkan gauss [1,2,1]: sparkle ter-encode codec
 * lebih lunak dari alpha katalog yang tajam, reverse dengan map
 * tajam menyisakan outline diamond gelap tipis di siluet (terlihat
 * di crop zoom hasil exact garis neon 1 Jan 2027). Di frame
 * berstruktur terang langkah poles outline dimatikan demi menjaga
 * garisnya, jadi kelembutan alpha yang menghapus outline-nya:
 * sintetis MAE ROI lintas blur encode tajam..box5 membaik
 * 0,58-2,13 (tajam) -> 0,48-1,33 (gauss3), terbaik di blur
 * encode yang realistis (box3/gauss3: 0,56/0,48).
 */
export function alphaMapLembutWatermark(alphaMap: Float32Array, size: number): Float32Array {
  const cached = alphaLembutCache.get(alphaMap)
  if (cached) return cached
  const kernel = [1, 2, 1]
  const tmp = new Float32Array(alphaMap.length)
  const out = new Float32Array(alphaMap.length)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let j = 0
      for (let k = -1; k <= 1; k++) {
        const qx = Math.max(0, Math.min(size - 1, x + k))
        j += alphaMap[y * size + qx] * kernel[k + 1]
      }
      tmp[y * size + x] = j / 4
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let j = 0
      for (let k = -1; k <= 1; k++) {
        const qy = Math.max(0, Math.min(size - 1, y + k))
        j += tmp[qy * size + x] * kernel[k + 1]
      }
      out[y * size + x] = j / 4
    }
  }
  alphaLembutCache.set(alphaMap, out)
  return out
}

/**
 * Biaya outline pita siluet: MAE residu luminansi terhadap prediksi
 * latar eksterior horizontal pada piksel dekat siluet (alpha <0,52,
 * <=4px dari luar support). Dipakai MEMILIH varian alpha per frame
 * berstruktur terang, bukan gerbang verifikasi (garis struktur itu
 * sendiri membuat nilai absolutnya besar). Terukur sintetis meja
 * tepi miring/neon/datar x encode tajam/lembut 2 Jan 2027: peringkat
 * biaya ini selalu sama dengan peringkat MAE ROI terhadap latar asli.
 */
const pitaBandCache = new WeakMap<Float32Array, Map<string, Float32Array>>()

export function biayaOutlineBandWatermark(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
  alphaReferensi?: Float32Array,
): number {
  const { x, y, width: w, height: h } = plan
  // Pita siluet selalu dari alpha katalog asli, bukan varian yang
  // sedang dinilai: alpha lembut memperlebar pita dan membuat
  // biayanya terlihat lebih kecil dari varian tajam secara tidak adil.
  const alphaMap = alphaReferensi ?? plan.alphaMap
  if (alphaMap.length !== w * h) return Infinity
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  const lum = (px: number, py: number): number => {
    const cx = Math.max(0, Math.min(frameWidth - 1, px))
    const cy = Math.max(0, Math.min(frameHeight - 1, py))
    const idx = (cy * frameWidth + cx) * 4
    return (frame[idx] + frame[idx + 1] + frame[idx + 2]) / 3
  }
  // Daftar piksel pita di-cache per alphaMap+ukuran: simulasi per
  // frame memanggil biaya ini belasan kali dan pencarian pita
  // 52x52x81 adalah biaya terbesarnya. Isi: [px, py, kiri, kanan, fh].
  let perUkuran = pitaBandCache.get(alphaMap)
  if (!perUkuran) { perUkuran = new Map(); pitaBandCache.set(alphaMap, perUkuran) }
  const kunci = `${w}x${h}`
  let pita = perUkuran.get(kunci)
  if (!pita) {
    const alphaDi = (px: number, py: number): number =>
      px >= 0 && px < w && py >= 0 && py < h ? alphaMap[py * w + px] : 0
    const daftar: number[] = []
    for (let py = -2; py < h + 2; py++) {
      const ry = Math.max(0, Math.min(h - 1, py))
      let kiri = -1
      let kanan = -1
      for (let q = 0; q < w; q++) {
        if (Math.abs(alphaMap[ry * w + q]) > 0.02) { if (kiri < 0) kiri = q; kanan = q }
      }
      if (kiri < 0) continue
      for (let px = -2; px < w + 2; px++) {
        if (alphaDi(px, py) >= 0.52) continue
        let dekatLuar = false
        let dekatDalam = false
        for (let dy = -4; dy <= 4; dy++) {
          for (let dx = -4; dx <= 4; dx++) {
            const qa = alphaDi(px + dx, py + dy)
            if (qa <= 0.02) dekatLuar = true
            if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2 && qa > 0.02) dekatDalam = true
          }
        }
        if (!dekatLuar || !dekatDalam) continue
        const fh = kanan > kiri ? Math.max(0, Math.min(1, (px - kiri) / (kanan - kiri))) : 0.5
        daftar.push(px, py, kiri, kanan, fh)
      }
    }
    pita = Float32Array.from(daftar)
    perUkuran.set(kunci, pita)
  }
  if (!pita.length) return Infinity
  let jumlah = 0
  for (let i = 0; i < pita.length; i += 5) {
    const px = pita[i], py = pita[i + 1], kiri = pita[i + 2], kanan = pita[i + 3], fh = pita[i + 4]
    const bg = lum(x + kiri - 4, y + py) * (1 - fh) + lum(x + kanan + 4, y + py) * fh
    jumlah += Math.abs(lum(x + px, y + py) - bg)
  }
  return jumlah / (pita.length / 5)
}

/**
 * Campuran alpha katalog tajam (t=0) ke alpha lembut (t=1).
 * Encode upstream tidak selalu di salah satu ujung: kompresi video
 * bisa melunakkan sparkle sebagian, dan varian ujung yang salah
 * menyisakan bayang interior/outline tipis di zoom.
 */
const alphaCampuranCache = new WeakMap<Float32Array, Map<number, Float32Array>>()

export function alphaMapCampuranWatermark(
  alphaMap: Float32Array, size: number, t: number,
): Float32Array {
  if (t <= 0) return alphaMap
  const lembut = alphaMapLembutWatermark(alphaMap, size)
  if (t >= 1) return lembut
  // Di-cache: simulasi per frame memakai campuran yang sama berulang
  // kali dan mask siluet inpaint di-cache per alphaMap.
  let perT = alphaCampuranCache.get(alphaMap)
  if (!perT) { perT = new Map(); alphaCampuranCache.set(alphaMap, perT) }
  let out = perT.get(t)
  if (!out) {
    out = new Float32Array(alphaMap.length)
    for (let i = 0; i < alphaMap.length; i++) {
      out[i] = alphaMap[i] * (1 - t) + lembut[i] * t
    }
    perT.set(t, out)
  }
  return out
}

/**
 * Biaya bayang hasil simulasi satu frame: biaya outline band
 * (MAE residu pita vs prediksi horizontal) + |residu tepi
 * bertanda| + 0,25x |residu inti| terhadap prediksi latar H+V.
 * Residu tepi bertanda adalah yang dilihat mata sebagai outline
 * diamond gelap/terang: video pangeran candi 2 Jan 2027 residu
 * tepi -3,5..-7,9 (outline jelas di lengan kulit mulus) lolos
 * gerbang verifikasi lama |tepi|<=8 dan biaya band lama tidak
 * menghukumnya cukup untuk memilih poles. Bobot ini membuat
 * kandidat yang menambal outline menang atas kandidat yang
 * hanya menghaluskan pita, selama penalti tekstur (di pemanggil)
 * tidak membuktikan latarnya rusak.
 */
export function biayaBayangWatermark(
  frame: Uint8Array,
  frameWidth: number,
  frameHeight: number,
  plan: FramePlan,
  alphaKatalog: Float32Array,
): number {
  const residu = skorResiduOutlineWatermark(
    frame, frameWidth, frameHeight, { ...plan, alphaMap: alphaKatalog },
  )
  return biayaOutlineBandWatermark(frame, frameWidth, plan, alphaKatalog)
    + Math.abs(residu.tepi)
    + 0.25 * Math.abs(residu.inti)
}
/**
 * Pilih varian alpha frame berstruktur terang lewat simulasi pada
 * crop ROI frame ini sendiri: campuran bertingkat alpha katalog
 * tajam -> lembut (perilaku PR #298 di ujung lembut). Insiden
 * 2 Jan 2027 (kucing robot di meja bengkel): tepi meja terang
 * miring melintasi ROI memicu jalur struktur, alpha yang selalu
 * dilembutkan menggambar outline diamond gelap yang jelas terlihat
 * di permukaan meja datar (sparkle ter-encode ternyata tajam,
 * bukan lunak) dan verifikasi sampel t=3/6/9 meloloskannya
 * (sisa -2 ring 8 gain sisa -0,02).
 * Sintetis meja/neon/datar: encode tajam -> varian tajam MAE ROI
 * 0,18-0,65 vs lembut 1,26-1,47; encode lembut -> lembut
 * 0,26-0,62 vs tajam 1,08-1,81. Encode antara (t=0,25-0,75,
 * terukur 2 Jan 2027 meja+neon): biaya outline band selalu
 * memilih t yang sama dengan encode-nya, MAE ROI meja t=0,5
 * 1,16 vs pilihan biner lembut 1,46 dan neon 0,83 vs 1,08,
 * sisa maks turun ke 4-7 level abu. Campuran tengah kena penalti
 * biaya maks +1% supaya ujung tajam/lembut sejati tetap menang
 * saat seri derau, dan varian selain lembut hanya menang bila
 * biaya efektifnya <99,5% biaya lembut: pada encode lembut
 * sejati lembut adalah minimum, jadi frame neon lunak PR #298
 * tidak berubah.
 * Sejak 2 Jan 2027 malam kandidat juga mencakup inpaint kuat +
 * contour dan biaya menilai bayang outline eksplisit
 * (biayaBayangWatermark): outline gelap tipis di latar mulus
 * terlihat mata walau biaya band lama kecil. Poles hanya menang
 * bila simulasi membuktikan bayangnya lebih kecil tanpa
 * mengoles tekstur/struktur (penalti tekstur ikut dihitung).
 */

export function pilihPlanStrukturWatermark(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): FramePlan {
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  const margin = 16
  const cx0 = Math.max(0, plan.x - margin)
  const cy0 = Math.max(0, plan.y - margin)
  const cx1 = Math.min(frameWidth, plan.x + plan.width + margin)
  const cy1 = Math.min(frameHeight, plan.y + plan.height + margin)
  const cw = cx1 - cx0
  const crop = new Uint8Array(cw * (cy1 - cy0) * 4)
  for (let gy = cy0; gy < cy1; gy++) {
    crop.set(
      frame.subarray((gy * frameWidth + cx0) * 4, (gy * frameWidth + cx1) * 4),
      (gy - cy0) * cw * 4,
    )
  }
  const ch = cy1 - cy0
  const inset = Math.max(4, Math.round(plan.width / 6))
  const teksturLuar = (
    energiTeksturWatermark(frame, frameWidth, plan.x - 56, plan.y, plan.x - 8, plan.y + plan.height)
    + energiTeksturWatermark(frame, frameWidth, plan.x, plan.y - 64, plan.x + plan.width, plan.y - 8)
  ) / 2
  const kandidat = (
    alphaMap: Float32Array, poles: boolean,
  ): { plan: FramePlan; biaya: number; band: number; residuTepi: number } => {
    const p: FramePlan = {
      ...plan, blurResidual: false, alphaMap,
      x: plan.x - cx0, y: plan.y - cy0,
      polesOutline: poles, polesKuat: poles, polesContour: poles,
    }
    const analisis = analisisGainRobustWatermark(crop, cw, p)
    if (analisis) {
      p.alphaGain = Math.min(1.15,
        Math.max(0.05, analisis.gain) * (plan.gainAdaptifSkala ?? 1))
    }
    const simulasi = new Uint8Array(crop)
    applyReverseAlphaToFrame(simulasi, cw, p)
    if (poles) {
      inpaintOutlineSiluetPadaFrame(simulasi, cw, p, true)
      repairContourPadaFrame(simulasi, cw, p)
    }
    const biaya = biayaBayangWatermark(simulasi, cw, ch, p, plan.alphaMap)
      + 2.5 * Math.abs(
        energiTeksturWatermark(
          simulasi, cw, p.x + inset, p.y + inset,
          p.x + plan.width - inset, p.y + plan.height - inset,
        ) - teksturLuar,
      )
    const residu = skorResiduOutlineWatermark(
      simulasi, cw, ch, { ...p, alphaMap: plan.alphaMap },
    )
    return {
      plan: { ...p, x: plan.x, y: plan.y }, biaya, residuTepi: residu.tepi,
      band: biayaOutlineBandWatermark(simulasi, cw, p, plan.alphaMap),
    }
  }
  const lembut = kandidat(alphaMapLembutWatermark(plan.alphaMap, plan.width), false)
  // Tahap 1: varian alpha dipilih biaya outline band seperti
  // terkunci PR #310 (biaya bayang+tekstur terbukti menggeser
  // pilihan alpha meja miring t=0,5 dan merusak MAE-nya).
  let terbaik = lembut
  let bandTerbaik = lembut.band
  for (const t of [0.75, 0.5, 0.25, 0]) {
    const k = kandidat(alphaMapCampuranWatermark(plan.alphaMap, plan.width, t), false)
    // Penalti kecil campuran tengah (maks +1% di t=0,5): pada encode
    // ujung sejati biaya tetangga bisa menang tipis karena derau
    // (neon tajam t=0,25 biaya 14,37 vs tajam 14,39 tapi MAE ROI
    // 0,61 vs 0,58), ujung yang benar harus tetap menang saat seri.
    const bandEfektif = k.band * (1 + 0.01 * 4 * t * (1 - t))
    if (bandEfektif < bandTerbaik) {
      terbaik = k
      bandTerbaik = bandEfektif
    }
  }
  const terpilih = bandTerbaik < lembut.band * 0.995 ? terbaik : lembut
  // Tahap 2: poles inpaint kuat+contour hanya bila outline gelap
  // terbukti ada di hasil terpilih (residu tepi < -3; residu
  // positif adalah garis terang itu sendiri, bukan outline) dan
  // biaya bayangnya terbukti turun >5%: tanpa gerbang ini inpaint
  // mengoles garis struktur (neon sintetis MAE ROI 5,4 -> 10,1
  // saat poles selalu ikut kandidat).
  if (terpilih.residuTepi < -3) {
    const poles = kandidat(terpilih.plan.alphaMap, true)
    if (poles.biaya < terpilih.biaya * 0.95) return poles.plan
  }
  return terpilih.plan
}

/** Energi tekstur frekuensi-tinggi rata-rata (selisih luminansi
 *  tetangga kanan+bawah) di persegi frame. */
function energiTeksturWatermark(
  frame: Uint8Array, frameWidth: number,
  x0: number, y0: number, x1: number, y1: number,
): number {
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  const ax0 = Math.max(0, x0), ay0 = Math.max(0, y0)
  const ax1 = Math.min(frameWidth - 1, x1), ay1 = Math.min(frameHeight - 1, y1)
  if (ax1 <= ax0 || ay1 <= ay0) return 0
  const lum = (px: number, py: number): number => {
    const idx = (py * frameWidth + px) * 4
    return (frame[idx] + frame[idx + 1] + frame[idx + 2]) / 3
  }
  let jumlah = 0
  let n = 0
  for (let py = ay0; py < ay1; py++) {
    for (let px = ax0; px < ax1; px++) {
      const l = lum(px, py)
      jumlah += Math.abs(l - lum(px + 1, py)) + Math.abs(l - lum(px, py + 1))
      n += 2
    }
  }
  return n ? jumlah / n : 0
}

/**
 * Pilih varian alpha + poles frame BUKAN struktur terang lewat
 * simulasi pada crop ROI frame ini sendiri. Insiden 2 Jan 2027
 * sore (kucing ilmuwan, meja kayu bertekstur + tabung kaca):
 * bayang diamond masih terlihat sesudah PR #310 karena frame ini
 * tidak memicu jalur struktur (outlier 0,00-0,05), jadi poles lama
 * selalu jalan — blur residual + inpaint outline menggambar patch
 * diamond halus di atas serat kayu (sintetis kayu ter-encode:
 * reverse saja MAE ROI 2,00 pita -0,62; +blur 2,66; +inpaint
 * 3,06 pita -1,71; blur+inpaint 3,49). Biaya outline band saja
 * justru memilih poles (prediksi latar eksteriornya halus, patch
 * halus terlihat "bersih"), jadi biaya ditambah penalti selisih
 * energi tekstur dalam ROI vs cincin luarnya: patch yang mengoles
 * tekstur dihukum, outline sungguhan tetap dihukum biaya band.
 * Terukur sintetis kayu/gelap/terang/rumput/kain x encode
 * tajam/lembut 2 Jan 2027: bobot tekstur 1,5 memilih MAE terbaik
 * atau nyaris (total regret 1,32 dari 10 kasus, terburuk kain
 * 0,51; tanpa penalti regret 5,85 terburuk rumput 1,66), kayu
 * memilih reverse saja dan gelap/terang tetap poles seperti lama.
 * Contour repair tetap jalan sesudahnya (self-gating).
 */
export function pilihPlanFrameWatermark(
  frame: Uint8Array,
  frameWidth: number,
  plan: FramePlan,
): FramePlan {
  const frameHeight = Math.floor(frame.length / 4 / frameWidth)
  const margin = 16
  const cx0 = Math.max(0, plan.x - margin)
  const cy0 = Math.max(0, plan.y - margin)
  const cx1 = Math.min(frameWidth, plan.x + plan.width + margin)
  const cy1 = Math.min(frameHeight, plan.y + plan.height + margin)
  const cw = cx1 - cx0
  const crop = new Uint8Array(cw * (cy1 - cy0) * 4)
  for (let gy = cy0; gy < cy1; gy++) {
    crop.set(
      frame.subarray((gy * frameWidth + cx0) * 4, (gy * frameWidth + cx1) * 4),
      (gy - cy0) * cw * 4,
    )
  }
  const px = plan.x - cx0
  const py = plan.y - cy0
  const inset = Math.max(4, Math.round(plan.width / 6))
  // Tekstur luar dihitung dari frame asli (strip kiri + atas ROI),
  // crop simulasi cukup margin 16 supaya per frame murah.
  const teksturLuar = (
    energiTeksturWatermark(frame, frameWidth, plan.x - 56, plan.y, plan.x - 8, plan.y + plan.height)
    + energiTeksturWatermark(frame, frameWidth, plan.x, plan.y - 64, plan.x + plan.width, plan.y - 8)
  ) / 2
  // Pita siluet biaya outline dihitung sekali (alpha katalog asli,
  // sama seperti biayaOutlineBandWatermark) lalu dipakai semua
  // kandidat: [indeks piksel crop, indeks latar kiri, kanan, fh].
  const pita: number[] = []
  const alphaDi = (qx: number, qy: number): number =>
    qx >= 0 && qx < plan.width && qy >= 0 && qy < plan.height
      ? plan.alphaMap[qy * plan.width + qx] : 0
  for (let qy = -2; qy < plan.height + 2; qy++) {
    const ry = Math.max(0, Math.min(plan.height - 1, qy))
    let kiri = -1
    let kanan = -1
    for (let q = 0; q < plan.width; q++) {
      if (Math.abs(plan.alphaMap[ry * plan.width + q]) > 0.02) { if (kiri < 0) kiri = q; kanan = q }
    }
    if (kiri < 0) continue
    for (let qx = -2; qx < plan.width + 2; qx++) {
      if (alphaDi(qx, qy) >= 0.52) continue
      let dekatLuar = false
      let dekatDalam = false
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const qa = alphaDi(qx + dx, qy + dy)
          if (qa <= 0.02) dekatLuar = true
          if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2 && qa > 0.02) dekatDalam = true
        }
      }
      if (!dekatLuar || !dekatDalam) continue
      const fh = kanan > kiri ? Math.max(0, Math.min(1, (qx - kiri) / (kanan - kiri))) : 0.5
      const idx = (qx: number, qy: number): number => {
        const gx = Math.max(0, Math.min(cw - 1, px + qx))
        const gy = Math.max(0, Math.min(cy1 - cy0 - 1, py + qy))
        return (gy * cw + gx) * 4
      }
      pita.push(idx(qx, qy), idx(kiri - 4, qy), idx(kanan + 4, qy), fh)
    }
  }
  const lumDi = (f: Uint8Array, idx: number): number =>
    (f[idx] + f[idx + 1] + f[idx + 2]) / 3
  const biayaPita = (f: Uint8Array): number => {
    if (!pita.length) return Infinity
    let jumlah = 0
    for (let i = 0; i < pita.length; i += 4) {
      const bg = lumDi(f, pita[i + 1]) * (1 - pita[i + 3]) + lumDi(f, pita[i + 2]) * pita[i + 3]
      jumlah += Math.abs(lumDi(f, pita[i]) - bg)
    }
    return jumlah / (pita.length / 4)
  }
  let terbaik: FramePlan | null = null
  let biayaTerbaik = Infinity
  for (const t of [0, 0.5, 1]) {
    const alphaMap = alphaMapCampuranWatermark(plan.alphaMap, plan.width, t)
    const dasar: FramePlan = { ...plan, alphaMap, x: px, y: py }
    const analisis = analisisGainRobustWatermark(crop, cw, dasar)
    if (analisis) {
      dasar.alphaGain = Math.min(1.15,
        Math.max(0.05, analisis.gain) * (plan.gainAdaptifSkala ?? 1))
    }
    // t cukup 0/0,5/1: regret subset terukur 1,49 vs 1,32 penuh,
    // simulasi jauh lebih murah per frame. Sejak 2 Jan 2027 malam
    // poles TIDAK lagi dilarang di tekstur luar tinggi: larangan
    // itu menyisakan outline tepi -6..-12 di kayu/daun (inpaint
    // menurunkannya ke -1..-3) dan outline gelap -3,5..-7,9 di
    // kulit mulus/daun gelap lolos gerbang lama. Semua mode kini
    // disimulasikan persis seperti diterapkan pemanggil (termasuk
    // contour repair, yang dulu jalan tanpa simulasi) dan biaya
    // menghukum bayang outline eksplisit |residu tepi| +
    // 0,25x|residu inti| di samping band + penalti tekstur 2,5x, jadi
    // poles hanya menang bila bayangnya terbukti lebih kecil
    // tanpa mengoles tekstur latar.
    type ModePoles = 'tanpa' | 'blur' | 'inpaint' | 'inpaintKuat' | 'inpaintKuat2x'
    const nilaiMode = (mode: ModePoles): { p: FramePlan; biaya: number; residuTepi: number } => {
      const p: FramePlan = {
        ...dasar,
        blurResidual: mode === 'blur',
        polesOutline: mode === 'inpaint' || mode === 'inpaintKuat' || mode === 'inpaintKuat2x',
        polesKuat: mode === 'inpaintKuat' || mode === 'inpaintKuat2x',
        polesPutaran: mode === 'inpaintKuat2x' ? 2 : 1,
        polesContour: true,
      }
      const simulasi = new Uint8Array(crop)
      applyReverseAlphaToFrame(simulasi, cw, p)
      // Contour repair tidak disimulasikan per kandidat (biaya
      // terbesar simulasi; self-gating dan tetap jalan sesudah
      // pilihan di pemanggil seperti perilaku lama).
      for (let putaran = 0; putaran < (p.polesPutaran ?? 1); putaran++) {
        if (p.polesOutline) inpaintOutlineSiluetPadaFrame(simulasi, cw, p, p.polesKuat)
      }
      const residu = skorResiduOutlineWatermark(
        simulasi, cw, cy1 - cy0, { ...p, alphaMap: plan.alphaMap },
      )
      const biaya = (biayaPita(simulasi)
        + Math.abs(residu.tepi)
        + 0.25 * Math.abs(residu.inti)) * (1 + 0.01 * 4 * t * (1 - t))
        + 2.5 * Math.abs(
          energiTeksturWatermark(
            simulasi, cw, px + inset, py + inset,
            px + plan.width - inset, py + plan.height - inset,
          ) - teksturLuar,
        )
      return { p, biaya, residuTepi: residu.tepi }
    }
    const hasilMode = (['tanpa', 'blur'] as const).map(nilaiMode)
    // Inpaint hanya ikut bila outline gelap terbukti ada di hasil
    // tanpa poles (residu tepi < -3): tanpa gerbang ini ia menang
    // di latar gradien warna/tekstur dan menaikkan MAE ROI nyata
    // (tes exact katalog 8,79 vs ambang 7,66; daun/kain sintetis
    // MAE naik ~0,6 tanpa outline yang perlu ditambal).
    if (hasilMode[0].residuTepi < -3) {
      hasilMode.push(nilaiMode('inpaint'), nilaiMode('inpaintKuat'), nilaiMode('inpaintKuat2x'))
    }
    // Histeresis poles: inpaint hanya menggantikan tanpa/blur
    // bila biayanya turun >8% — kemenangan tipis di latar gradien
    // warna terbukti menaikkan MAE ROI nyata (tes exact katalog
    // 7,80 vs ambang 7,73), sedangkan outline kayu/daun/kulit
    // yang memang butuh poles turun biayanya jauh di atas itu.
    const biayaNonPoles = Math.min(hasilMode[0].biaya, hasilMode[1].biaya)
    for (const { p, biaya } of hasilMode) {
      if (p.polesOutline && biaya >= biayaNonPoles * 0.92) continue
      if (biaya < biayaTerbaik) {
        biayaTerbaik = biaya
        terbaik = { ...p, x: plan.x, y: plan.y }
      }
    }
  }
  return terbaik ?? plan
}

/**
 * Plan geometri sparkle Omni Flash portrait yang dikenal persis dari
 * bukti produksi: 720x1280 -> 48@(576,1136), 1080x1920 -> 72@(864,1704)
 * (x=0,8*lebar, y=0,8875*tinggi, ukuran=lebar/15). Dipakai bila deteksi
 * miss/skor rendah — mis. sparkle di kain putih kontras rendah (scene 1
 * batch 40 Dracin: deteksi frame penuh 13-41 detik per frame dan
 * sebagian miss, lalu jatuh ke sampling bergerak rapat frame penuh
 * yang macet >600 detik). Hasil generate Omni memang selalu
 * berwatermark di geometri ini; gerbang verifikasi sisa/ring sesudah
 * encode tetap menentukan bersih atau tidak. Null di luar portrait
 * ~9:16.
 */
export function planGeometriOmniWatermark(
  width: number,
  height: number,
  katalog: FramePlan | null,
): FramePlan | null {
  if (!katalog) return null
  const rasio = width / height
  if (rasio < 0.5 || rasio > 0.65) return null
  const size = Math.round(width / 15)
  if (size < 32 || size > 96) return null
  const x = Math.round(width * 0.8)
  const y = Math.round(height * (1136 / 1280))
  if (x + size > width || y + size > height) return null
  const alphaMap = size === katalog.width
    ? katalog.alphaMap
    : resampleAlphaBilinear(katalog.alphaMap, katalog.width, katalog.height, size, size)
  // Blur residual lembut bermasker-alpha (radius 3, campuran 0,7):
  // reverse-alpha menyisakan outline diamond sangat tipis yang lolos
  // skor sisa/ring tapi terlihat mata di tekstur rumput/batu (job
  // candi #2393, kain putih Dracin batch 40). Terukur 336 frame
  // mentah #2393: residu tepi p90 4,5 -> 2,3, maks 10,2 -> 5,3,
  // sisa tidak memburuk. Bukan blur pojok seam: hanya piksel
  // bermasker alpha sparkle yang dicampur.
  return {
    x, y, width: size, height: size, alphaMap, alphaGain: 0.6,
    blurResidual: true, blurResidualRadius: 3, blurResidualMix: 0.7,
  }
}

/**
 * Refine geometri+gain plan terdeteksi SEBELUM encode dengan simulasi
 * reverse-alpha+contour pada crop frame sampel nyata. Insiden dracin
 * 28 Des 2026 16:32 WIB Scene 3: plan terdeteksi 72x72@(864,1704)
 * skor lintas 61, sesudah encode sisa 18 (= ambang, gagal) ring 16.
 * Sparkle nyata portrait 1080p adalah 76@(862,1702) — pusat sama,
 * plan 72 kekecilan 4px dan alpha resample-nya lebih tajam sehingga
 * menyisakan outline/residu. Skor template mentah justru sedikit
 * lebih tinggi di 72 daripada 76 (sintetis 62,7 vs 62,5), jadi
 * peringkat skor tidak bisa membedakan; yang membedakan adalah
 * residu+ring SESUDAH reverse-alpha (sintetis plan 72 ring 46-69,
 * plan 76 ring ~1, sisa ~0). Simulasi ini memilih kandidat
 * ukuran/gain dengan prediksi residu terburuk terkecil, lalu tetap
 * SATU encode geometri terbaik (logika menu terkunci) dan gerbang
 * verifikasi sesudah encode tidak dilonggarkan sama sekali.
 */
export interface KandidatRefineWatermark {
  plan: FramePlan
  biaya: number
}

/**
 * Daftar kandidat refine terurut biaya simulasi terkecil. Retry Scene 3
 * 16:47 WIB sesudah 012a5c0 gagal dengan angka IDENTIK (plan 72 sisa 18
 * ring 16): di frame nyata biaya simulasi bisa tetap memenangkan ukuran
 * terdeteksi 72 (latar pojok ramai membuat kandidat 76 terlihat overshoot
 * di simulasi pra-encode), jadi satu encode geometri terpilih mengulang
 * kegagalan yang sama persis. Daftar ini memungkinkan encode kedua
 * geometri BERBEDA bila encode pertama gagal verifikasi — Retry tidak
 * bisa berakhir pada plan gagal yang sama tanpa mencoba 76/80.
 */
export function daftarKandidatRefineWatermark(
  plan: FramePlan,
  frames: Uint8Array[],
  frameWidth: number,
  frameHeight: number,
): KandidatRefineWatermark[] {
  if (!frames.length || plan.width !== plan.height) return [{ plan, biaya: Infinity }]
  const margin = 48
  const cx = plan.x + plan.width / 2
  const cy = plan.y + plan.height / 2
  const rx = Math.max(0, Math.floor(plan.x - margin))
  const ry = Math.max(0, Math.floor(plan.y - margin))
  const rw = Math.min(frameWidth - rx, plan.width + margin * 2)
  const rh = Math.min(frameHeight - ry, plan.height + margin * 2)
  if (rw < plan.width || rh < plan.height) return [{ plan, biaya: Infinity }]
  // Sampel yang sama dengan verifikasi sesudah encode (titik 1..3),
  // bukan titik 0 yang bisa fade-in/hitam dan menggeser biaya simulasi.
  const framesPakai = frames.length >= 4 ? frames.slice(1, 4) : frames.slice(0, 3)
  const crops = framesPakai.map((rgba) => {
    const crop = new Uint8Array(rw * rh * 4)
    for (let y = 0; y < rh; y++) {
      const src = ((ry + y) * frameWidth + rx) * 4
      crop.set(rgba.subarray(src, src + rw * 4), y * rw * 4)
    }
    return crop
  })
  const daftar: KandidatRefineWatermark[] = []
  // Gain detektor antar-sampel bisa menyebar jauh (job #2385 konten
  // terang: 0,40-0,60 untuk sparkle yang sama) dan plan awal bisa
  // membawa gain sampel terendah; faktor hanya +-15% tidak pernah
  // mencapai gain yang bersih (0,55-0,60). Rentang faktor diperlebar
  // dan ukuran +12 ikut dicoba; biaya simulasi yang memilih, ambang
  // verifikasi sesudah encode tidak berubah.
  for (const delta of [-8, -4, 0, 4, 8, 12]) {
    const size = plan.width + delta
    if (size < 24 || size > 192) continue
    const x = Math.round(cx - size / 2)
    const y = Math.round(cy - size / 2)
    if (x < 0 || y < 0 || x + size > frameWidth || y + size > frameHeight) continue
    for (const faktorGain of [0.8, 0.9, 1, 1.15, 1.3, 1.45]) {
      const kandidat = {
        ...planSkala(plan, x, y, size),
        alphaGain: Math.min(1.5, Math.max(0.25, plan.alphaGain * faktorGain)),
      }
      let biaya = -Infinity
      for (const crop of crops) {
        const salinan = new Uint8Array(crop)
        const planCrop = { ...kandidat, x: kandidat.x - rx, y: kandidat.y - ry }
        // Encode nyata memakai gain adaptif per frame; simulasi harus
        // menilai jalur yang sama, bukan gain tetap kandidat, supaya
        // biaya memprediksi hasil encode (batch 39: gain tetap selalu
        // gagal di salah satu frame, gain adaptif lolos semua).
        const analisisCrop = analisisGainRobustWatermark(salinan, rw, planCrop)
        const strukturCrop = !!analisisCrop &&
          analisisCrop.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK
        if (analisisCrop !== null) {
          planCrop.alphaGain = Math.max(0.05, Math.min(1.15, analisisCrop.gain))
        }
        if (strukturCrop) {
          Object.assign(planCrop, pilihPlanStrukturWatermark(salinan, rw, planCrop))
        } else {
          Object.assign(planCrop, pilihPlanFrameWatermark(salinan, rw, planCrop))
        }
        applyReverseAlphaToFrame(salinan, rw, planCrop)
        for (let putaran = 0; putaran < (planCrop.polesPutaran ?? 1); putaran++) {
          if (planCrop.polesOutline !== false && (!strukturCrop || planCrop.polesOutline === true)) inpaintOutlineSiluetPadaFrame(salinan, rw, planCrop, planCrop.polesKuat)
          if (planCrop.polesContour !== false && (!strukturCrop || planCrop.polesContour === true)) repairContourPadaFrame(salinan, rw, planCrop)
        }
        const sisa = skorTemplatePlanWatermark(salinan, rw, planCrop)
        // Sisa juga dinilai pada geometri terdeteksi awal, persis
        // verifikasi sesudah encode: kandidat lebih besar bisa terlihat
        // bersih pada geometrinya sendiri tapi menyisakan outline
        // diamond gelap di geometri asli (job #2385: kandidat 56
        // sisa geometri sendiri -6..8, sisa geometri awal 9,7-15,4
        // dan outline gelap terlihat mata).
        const sisaAwal = skorTemplatePlanWatermark(
          salinan, rw, { ...plan, x: plan.x - rx, y: plan.y - ry },
        )
        const ring = skorOutlineRingPlanWatermark(salinan, rw, rh, planCrop)
        // Outline gelap: pita tepi alpha jauh lebih gelap dari luar
        // kotak. Ring saja melewatkannya bila inti ikut gelap.
        let jTepi = 0, nTepi = 0, jLuar = 0, nLuar = 0
        for (let py = 0; py < size; py++) {
          for (let px = 0; px < size; px++) {
            const a = kandidat.alphaMap[py * size + px]
            if (!(a > 0.03 && a <= 0.3)) continue
            const idx = ((planCrop.y + py) * rw + planCrop.x + px) * 4
            jTepi += (salinan[idx] + salinan[idx + 1] + salinan[idx + 2]) / 3
            nTepi++
          }
        }
        for (let py = Math.max(0, planCrop.y - 16); py < Math.min(rh, planCrop.y + size + 16); py++) {
          for (let px = Math.max(0, planCrop.x - 16); px < Math.min(rw, planCrop.x + size + 16); px++) {
            if (px >= planCrop.x && px < planCrop.x + size && py >= planCrop.y && py < planCrop.y + size) continue
            const idx = (py * rw + px) * 4
            jLuar += (salinan[idx] + salinan[idx + 1] + salinan[idx + 2]) / 3
            nLuar++
          }
        }
        const tepiGelap = nTepi && nLuar ? -(jTepi / nTepi - jLuar / nLuar) * 1.5 : -Infinity
        // Outline pada geometri AWAL juga dinilai: kandidat lebih
        // besar (60 dari sparkle 48, job #2385) pita tepinya berada
        // di luar outline asli sehingga tepiGelap kandidat terlihat
        // aman, padahal outline diamond gelap di posisi asli terlihat
        // mata. Pita tepi plan awal menangkapnya.
        let jTepiAwal = 0, nTepiAwal = 0
        for (let py = 0; py < plan.height; py++) {
          for (let px = 0; px < plan.width; px++) {
            const a = plan.alphaMap[py * plan.width + px]
            if (!(a > 0.03 && a <= 0.3)) continue
            const idx = ((plan.y - ry + py) * rw + plan.x - rx + px) * 4
            jTepiAwal += (salinan[idx] + salinan[idx + 1] + salinan[idx + 2]) / 3
            nTepiAwal++
          }
        }
        const tepiGelapAwal = nTepiAwal && nLuar
          ? -(jTepiAwal / nTepiAwal - jLuar / nLuar) * 1.5
          : -Infinity
        // Sisa positif = sparkle masih ada; sisa negatif besar =
        // diamond hitam overshoot. Keduanya kegagalan, ring outline
        // dan tepi gelap kegagalan berikutnya. Biaya = yang terburuk
        // di semua sampel, ditambah penalti deviasi ukuran dari
        // deteksi: ukuran terdeteksi adalah geometri katalog nyata,
        // kandidat jauh lebih besar hanya boleh menang bila buktinya
        // jauh lebih baik (kasus 72->76 ring 46 vs 1 tetap menang).
        if (strukturCrop) {
          // Garis neon melintasi ROI: sisa/ring/tepiGelap membaca
          // garisnya sebagai kegagalan dan justru memenangkan
          // kandidat overgain yang menggelapkan garis. Biaya dari
          // gain sisa robust (bersih ~0,02 -> 2,4; sisa sparkle
          // 0,26 -> 31; overshoot -0,30 -> 36) pada skala yang sama.
          const gainSisa = skorGainSisaRobustWatermark(salinan, rw, planCrop)
          biaya = Math.max(biaya, gainSisa ? Math.abs(gainSisa.gain) * 120 : Infinity)
        } else {
          biaya = Math.max(
            biaya, sisa, sisaAwal, -sisaAwal * 0.7, ring, tepiGelap, tepiGelapAwal,
          )
        }
      }
      biaya += Math.abs(size - plan.width) * 0.8
      if (Number.isFinite(biaya)) daftar.push({ plan: kandidat, biaya })
    }
  }
  daftar.sort((a, b) => a.biaya - b.biaya)
  return daftar.length ? daftar : [{ plan, biaya: Infinity }]
}

export function refinePlanGeometriWatermark(
  plan: FramePlan,
  frames: Uint8Array[],
  frameWidth: number,
  frameHeight: number,
): FramePlan {
  return daftarKandidatRefineWatermark(plan, frames, frameWidth, frameHeight)[0].plan
}

export interface KandidatTemplateSparkle {
  x: number
  y: number
  size: number
  skor: number
}

/**
 * Cari sparkle putih berbentuk diamond di kuadran kanan-bawah dengan
 * skor template yang sama. Hanya dipakai bila semua kandidat detektor
 * frame-penuh skornya rendah (detektor memilih kandidat salah / miss):
 * tanpa ini finishing hanya bisa gagal jujur berulang-ulang. Geometri
 * hasil pencarian dipakai dengan alpha map engine yang di-resample —
 * reverse-alpha + contour tetap logika menu, yang diganti hanya cara
 * menemukan plan yang terbukti menempel pada sparkle nyata.
 */
export function cariKandidatTemplateSparkle(
  rgba: Uint8Array,
  width: number,
  height: number,
): KandidatTemplateSparkle | null {
  const lum = new Float32Array(width * height)
  for (let i = 0; i < width * height; i++) {
    lum[i] = (rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3
  }
  const skorKotak = (x: number, y: number, size: number): number => {
    let dalam = 0
    let nDalam = 0
    let luar = 0
    let nLuar = 0
    // Korelasi profil diamond: sparkle nyata luminansinya mengikuti
    // profil alpha (terang di pusat, meruncing ke ujung) corr >= 0,78
    // terbukti; objek terang pojok scene bersih corr 0,57. Tanpa gerbang
    // korelasi pencarian template merusak objek terang bukan sparkle.
    let sProf = 0
    let sLum = 0
    let sProf2 = 0
    let sLum2 = 0
    let sProfLum = 0
    let n = 0
    const langkah = size >= 72 ? 2 : 1
    for (let py = 0; py < size; py += langkah) {
      for (let px = 0; px < size; px += langkah) {
        const d = Math.abs(px - size / 2) + Math.abs(py - size / 2)
        const v = lum[(y + py) * width + (x + px)]
        if (d < size * 0.32) { dalam += v; nDalam++ }
        else if (d > size * 0.62 && d < size * 0.85) { luar += v; nLuar++ }
        const prof = Math.max(0, 1 - d / (size / 2))
        sProf += prof; sLum += v; sProf2 += prof * prof; sLum2 += v * v; sProfLum += prof * v; n++
      }
    }
    if (!nDalam || !nLuar || !n) return -Infinity
    const skor = dalam / nDalam - luar / nLuar
    if (skor < AMBANG_SKOR_TEMPLATE_WATERMARK) return skor
    const kov = sProfLum - (sProf * sLum) / n
    const varProf = sProf2 - (sProf * sProf) / n
    const varLum = sLum2 - (sLum * sLum) / n
    const corr = varProf > 0 && varLum > 0 ? kov / Math.sqrt(varProf * varLum) : 0
    return corr >= 0.65 ? skor : -Infinity
  }
  // Ukuran sparkle mengikuti sisi pendek frame (96px di 1080p dua
  // orientasi); skala lebar membuat pencarian landscape mencari
  // kotak sampai 192px yang tidak pernah ada.
  const skala = Math.min(width, height) / 1080
  const ukuran = [40, 48, 56, 64, 72, 76, 84, 96, 108]
    .map((s) => Math.max(24, Math.round(s * skala)))
    .filter((s, i, arr) => arr.indexOf(s) === i)
  let terbaik: KandidatTemplateSparkle | null = null
  // Ukuran besar dulu: inti diamond terang membuat ukuran kecil
  // skornya mirip, tetapi alpha map resample ukuran kecil terlalu
  // tajam dan reverse-alpha menghitamkan (sisa skor -27..-32 terbukti
  // scene 4/6). Ukuran lebih kecil hanya menang bila skornya jauh
  // lebih tinggi.
  for (const size of [...ukuran].reverse()) {
    const langkah = Math.max(2, Math.round(size / 16))
    // Sparkle Gemini selalu menempel pojok kanan-bawah (terbukti
    // 76@(862,1702)/1080x1920 dan katalog 48@(640,1200)/720x1280):
    // batasi pencarian ke pita pojok itu. Tanpa batas, pencarian
    // menemukan objek terang lain di tengah frame scene yang sudah
    // bersih dan reverse-alpha merusaknya (bukti scene 3 uji lokal).
    for (let y = Math.floor(height * 0.7); y + size <= height; y += langkah) {
      if (y + size < height * 0.82) continue
      for (let x = Math.floor(width * 0.6); x + size <= width; x += langkah) {
        if (x + size < width * 0.8) continue
        const skor = skorKotak(x, y, size)
        if (!terbaik || skor > terbaik.skor * 1.12) terbaik = { x, y, size, skor }
      }
    }
  }
  if (!terbaik) return null
  // Refine 1px di sekitar kandidat kasar.
  const kasar = terbaik
  for (let y = Math.max(0, kasar.y - 8); y <= Math.min(height - kasar.size, kasar.y + 8); y++) {
    for (let x = Math.max(0, kasar.x - 8); x <= Math.min(width - kasar.size, kasar.x + 8); x++) {
      const skor = skorKotak(x, y, kasar.size)
      if (skor > terbaik.skor) terbaik = { x, y, size: kasar.size, skor }
    }
  }
  return terbaik
}

/** Ambang skor template: sparkle nyata terbukti >= +44, palsu <= +10. */
export const AMBANG_SKOR_TEMPLATE_WATERMARK = 18

interface ProbeInfo {
  width: number
  height: number
  fps: number
  duration: number
  hasAudio: boolean
}

async function probeVideo(file: string): Promise<ProbeInfo> {
  // ffprobe bisa menggantung sesaat saat server sibuk (insiden job #2361
  // 30 Des 2026: dua kali timeout 30 detik stderr kosong pada file yang
  // terbukti sehat). Dua percobaan 15 detik: total budget sama, tapi
  // hang sesaat tidak langsung menggagalkan finalisasi.
  let stdout = ''
  let galatTerakhir: any = null
  for (let percobaan = 0; percobaan < 2 && !stdout; percobaan++) {
    try {
      const hasil = await execFileAsync('ffprobe', ['-protocol_whitelist', 'file,crypto,pipe',
        '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file,
      ], { timeout: 15000, maxBuffer: 4 * 1024 * 1024 })
      stdout = hasil.stdout
    } catch (e: any) { galatTerakhir = e }
  }
  if (!stdout) {
    throw new Error(`ffprobe gagal 2x (signal=${galatTerakhir?.signal || '-'} code=${galatTerakhir?.code ?? '-'}): ${String(galatTerakhir?.stderr || galatTerakhir?.message || '').slice(0, 200)}`)
  }
  const j = JSON.parse(stdout)
  const video = (j.streams || []).find((s: any) => s.codec_type === 'video')
  if (!video?.width || !video?.height) throw new Error('ffprobe: stream video tidak ditemukan')
  const rate = String(video.avg_frame_rate || '25/1')
  const [num, den] = rate.split('/').map(Number)
  const fps = den ? num / den : 25
  // Rotasi tampil (side_data displaymatrix / tag rotate lama): dimensi
  // probe harus dimensi yang dilihat user, bukan dimensi berkode.
  const rotasiSideData = (video.side_data_list || [])
    .map((s: any) => Number(s?.rotation))
    .find((n: number) => Number.isFinite(n) && n !== 0)
  const rotasiTag = Number(video.tags?.rotate)
  const tampil = dimensiTampilWatermark(
    video.width,
    video.height,
    rotasiSideData ?? (Number.isFinite(rotasiTag) ? rotasiTag : 0),
  )
  return {
    width: tampil.width,
    height: tampil.height,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 25,
    duration: Number(j.format?.duration) || 0,
    hasAudio: (j.streams || []).some((s: any) => s.codec_type === 'audio'),
  }
}

/** Ambil satu frame RGBA mentah pada waktu t (detik) dari file video. */
async function ambilFrameRgba(file: string, t: number, info: ProbeInfo): Promise<Uint8Array | null> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', [
      '-v', 'error', '-ss', String(Math.max(0, t)), '-protocol_whitelist', 'file,crypto,pipe', '-i', file,
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ], { timeout: 30000, encoding: 'buffer', maxBuffer: info.width * info.height * 4 + 1024 * 1024 })
    const buf = Buffer.from(stdout)
    if (buf.length < info.width * info.height * 4) return null
    return new Uint8Array(buf.subarray(0, info.width * info.height * 4))
  } catch {
    return null
  }
}

/** Jalankan proses anak sampai selesai; lempar bila exit code != 0. */
function jalankanProses(
  cmd: string,
  args: string[],
  setup?: (child: ReturnType<typeof spawn>) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), BATAS_PROSES_MS)
    child.stderr.on('data', (d) => { stderr += d.toString() })
    child.on('error', (e) => { clearTimeout(timer); reject(e) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`${cmd} keluar dengan kode ${code}: ${stderr.slice(-300)}`))
    })
    setup?.(child)
  })
}

/**
 * Pipeline exact: decode (rawvideo) -> transform per frame -> encode ulang
 * (libx264 + audio asli disalin). Frame diproses streaming, jadi memori
 * hanya menahan sepotong frame terakhir — bukan seluruh video mentah.
 */
/**
 * Filter normalisasi volume narasi affiliate: voiceover hasil generate
 * sering pelan (mean -36 s.d. -51 dB pada contoh live 24 Des 2026).
 * loudnorm satu lintasan ke -16 LUFS, true-peak -1,5 dB (aman clipping).
 */
export const FILTER_NORMALISASI_AUDIO_AFFILIATE = 'loudnorm=I=-16:TP=-1.5:LRA=11'

async function prosesExact(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
  plan: FramePlan | ((frameIndex: number, detik: number) => FramePlan | null),
  normalisasiAudio = false,
  contourRepair = false,
): Promise<void> {
  const frameBytes = info.width * info.height * 4
  const decode = spawn('ffmpeg', [
    '-v', 'error', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile, '-an', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const encodeArgs = [
    '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
    '-s', `${info.width}x${info.height}`, '-r', String(info.fps), '-protocol_whitelist', 'file,crypto,pipe', '-i', 'pipe:0',
    '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
    '-map', '0:v:0',
  ]
  if (info.hasAudio) encodeArgs.push('-map', '1:a?')
  encodeArgs.push(
    ...(info.width % 2 || info.height % 2
      ? ['-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2']
      : []),
    '-c:v', 'libx264', '-threads', '4', '-preset', PRESET_ENCODE, '-crf', CRF_ENCODE, '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    ...(info.hasAudio
      ? normalisasiAudio
        ? ['-af', FILTER_NORMALISASI_AUDIO_AFFILIATE, '-c:a', 'aac', '-b:a', '160k']
        : ['-c:a', 'copy']
      : []),
    '-shortest', outFile,
  )
  const encode = spawn('ffmpeg', ['-v', 'error', ...encodeArgs], { stdio: ['pipe', 'ignore', 'pipe'] })

  let stderr = ''
  decode.stderr.on('data', (d) => { stderr += d.toString() })
  encode.stderr.on('data', (d) => { stderr += d.toString() })
  const timer = setTimeout(() => { decode.kill('SIGKILL'); encode.kill('SIGKILL') }, BATAS_PROSES_MS)

  const tungguEncode = new Promise<number | null>((resolve) => {
    encode.on('error', () => resolve(null))
    encode.on('close', (code) => resolve(code))
  })
  const tungguDecode = new Promise<number | null>((resolve) => {
    decode.on('error', () => resolve(null))
    decode.on('close', (code) => resolve(code))
  })

  try {
    // Async iterator menjamin urutan frame: tidak ada dua handler `data`
    // yang bisa tumpang tindih memotong buffer yang sama.
    // Perakit frame tanpa salinan sisa: offset berjalan di buffer yang
    // sama, Buffer.concat hanya bila frame terpotong antar-chunk pipe.
    // Jalur lama menyalin sisa frame (megabyte) di event loop untuk
    // SETIAP frame — ikut memblokir API lain di proses yang sama.
    let potongan: Buffer[] = []
    let offsetPotongan = 0
    let totalPotongan = 0
    let frameIndex = 0
    let gainBerjalan: number | null = null
    for await (const chunk of decode.stdout as AsyncIterable<Buffer>) {
      potongan.push(chunk)
      totalPotongan += chunk.length
      while (totalPotongan >= frameBytes) {
        let frame: Buffer
        if (potongan.length === 1 && offsetPotongan + frameBytes <= potongan[0].length) {
          frame = potongan[0].subarray(offsetPotongan, offsetPotongan + frameBytes)
          offsetPotongan += frameBytes
          if (offsetPotongan >= potongan[0].length) {
            potongan = []
            offsetPotongan = 0
          }
        } else {
          const gabung = Buffer.concat(
            [potongan[0].subarray(offsetPotongan), ...potongan.slice(1)],
            totalPotongan,
          )
          frame = gabung.subarray(0, frameBytes)
          potongan = [gabung]
          offsetPotongan = frameBytes
        }
        totalPotongan -= frameBytes
        const planFrame = typeof plan === 'function'
          ? plan(frameIndex, info.fps > 0 ? frameIndex / info.fps : 0)
          : plan
        if (planFrame) {
          let planPakai = planFrame
          let strukturTerang = false
          if (contourRepair) {
            const analisis = analisisGainRobustWatermark(frame, info.width, planFrame)
            strukturTerang = !!analisis && analisis.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK
            const gainAdaptif = analisis === null
              ? null
              : Math.min(1.15, Math.max(0.05, analisis.gain) * (planFrame.gainAdaptifSkala ?? 1))
            if (gainAdaptif !== null) {
              // EMA cepat: estimasi frame ini bukti langsung; EMA
              // lambat 0,35 tertinggal saat latar pojok berubah
              // cepat (batch 39 scene 2 estimasi melompat 0,45->0,78,
              // gain pakai ~0,64 menyisakan sisa 22,8 gagal exact).
              gainBerjalan = gainBerjalan === null
                ? gainAdaptif
                : gainAdaptif
              planPakai = { ...planFrame, alphaGain: gainBerjalan }
            }
          }
          // Struktur terang asli melintasi ROI (garis neon lantai):
          // langkah poles menganggap garis itu residu outline lalu
          // menghapus/menymearkannya (sintetis MAE ROI reverse-saja
          // 1,19 -> poles penuh 4,58). Reverse-alpha robust saja
          // yang bersih di sini; poles tetap jalan di latar biasa.
          // Alpha dilembutkan supaya outline siluet tidak tersisa.
          if (strukturTerang) {
            planPakai = pilihPlanStrukturWatermark(frame, info.width, planPakai)
          } else if (contourRepair) {
            planPakai = pilihPlanFrameWatermark(frame, info.width, planPakai)
          }
          applyReverseAlphaToFrame(frame, info.width, planPakai)
          // Poles mengikuti pilihan simulasi per frame persis
          // (termasuk frame struktur yang memilih inpaint kuat);
          // plan tanpa pilihan simulasi berperilaku seperti lama.
          for (let putaran = 0; putaran < (planPakai.polesPutaran ?? 1); putaran++) {
            if (contourRepair && planPakai.polesOutline !== false && (!strukturTerang || planPakai.polesOutline === true)) inpaintOutlineSiluetPadaFrame(frame, info.width, planPakai, planPakai.polesKuat)
            if (contourRepair && planPakai.polesContour !== false && (!strukturTerang || planPakai.polesContour === true)) repairContourPadaFrame(frame, info.width, planPakai)
          }
        }
        frameIndex++
        if (!encode.stdin.write(frame)) {
          await new Promise<void>((r) => encode.stdin.once('drain', () => r()))
        }
      }
    }
    encode.stdin.end()
    const [kodeDecode, kodeEncode] = await Promise.all([tungguDecode, tungguEncode])
    if (kodeDecode !== 0) throw new Error(`decode keluar dengan kode ${kodeDecode}: ${stderr.slice(-300)}`)
    if (kodeEncode !== 0) throw new Error(`encode keluar dengan kode ${kodeEncode}: ${stderr.slice(-300)}`)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Encode exact jalur strip ROI untuk plan statis tunggal (katalog
 * Omni): hanya potongan pojok watermark yang lewat pipe Node
 * (mis. 176x176), bukan frame penuh 720x1280 x 450 frame = 1,66 GB
 * rawvideo yang membuat tahap bersih molor menit-menitan di bawah
 * kontensi CPU. FFmpeg yang meng-overlay strip bersih ke frame asli
 * dan encode libx264 ultrafast seperti jalur penuh.
 */
async function prosesExactStrip(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
  plan: FramePlan,
  normalisasiAudio = false,
): Promise<void> {
  const margin = 64
  const rx = Math.max(0, Math.floor((plan.x - margin) / 2) * 2)
  const ry = Math.max(0, Math.floor((plan.y - margin) / 2) * 2)
  const rw = Math.min(info.width - rx, Math.ceil((plan.x + plan.width + margin - rx) / 2) * 2)
  const rh = Math.min(info.height - ry, Math.ceil((plan.y + plan.height + margin - ry) / 2) * 2)
  const planStrip: FramePlan = { ...plan, x: plan.x - rx, y: plan.y - ry }
  const frameBytes = rw * rh * 4
  const decode = spawn('ffmpeg', [
    '-v', 'error', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
    '-an', '-vf', `crop=${rw}:${rh}:${rx}:${ry}`,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const encodeArgs = [
    '-y',
    '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${rw}x${rh}`, '-r', String(info.fps),
    '-protocol_whitelist', 'file,crypto,pipe', '-i', 'pipe:0',
    '-filter_complex', `[0:v][1:v]overlay=${rx}:${ry}[v]`,
    '-map', '[v]',
  ]
  if (info.hasAudio) encodeArgs.push('-map', '0:a?')
  encodeArgs.push(
    '-c:v', 'libx264', '-threads', '4', '-preset', PRESET_ENCODE, '-crf', CRF_ENCODE, '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    ...(info.hasAudio
      ? normalisasiAudio
        ? ['-af', FILTER_NORMALISASI_AUDIO_AFFILIATE, '-c:a', 'aac', '-b:a', '160k']
        : ['-c:a', 'copy']
      : []),
    '-shortest', outFile,
  )
  const encode = spawn('ffmpeg', ['-v', 'error', ...encodeArgs], { stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = ''
  decode.stderr.on('data', (d) => { stderr += d.toString() })
  encode.stderr.on('data', (d) => { stderr += d.toString() })
  const timer = setTimeout(() => { decode.kill('SIGKILL'); encode.kill('SIGKILL') }, BATAS_PROSES_MS)
  const tungguEncode = new Promise<number | null>((resolve) => {
    encode.on('error', () => resolve(null))
    encode.on('close', (code) => resolve(code))
  })
  const tungguDecode = new Promise<number | null>((resolve) => {
    decode.on('error', () => resolve(null))
    decode.on('close', (code) => resolve(code))
  })
  try {
    let potongan: Buffer[] = []
    let offsetPotongan = 0
    let totalPotongan = 0
    let gainBerjalan: number | null = null
    for await (const chunk of decode.stdout as AsyncIterable<Buffer>) {
      potongan.push(chunk)
      totalPotongan += chunk.length
      while (totalPotongan >= frameBytes) {
        let frame: Buffer
        if (potongan.length === 1 && offsetPotongan + frameBytes <= potongan[0].length) {
          frame = potongan[0].subarray(offsetPotongan, offsetPotongan + frameBytes)
          offsetPotongan += frameBytes
          if (offsetPotongan >= potongan[0].length) { potongan = []; offsetPotongan = 0 }
        } else {
          const gabung = Buffer.concat(
            [potongan[0].subarray(offsetPotongan), ...potongan.slice(1)],
            totalPotongan,
          )
          frame = gabung.subarray(0, frameBytes)
          potongan = [gabung]
          offsetPotongan = frameBytes
        }
        totalPotongan -= frameBytes
        const analisis = analisisGainRobustWatermark(frame, rw, planStrip)
        const strukturTerang = !!analisis && analisis.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK
        const gainAdaptif = analisis === null
          ? null
          : Math.min(1.15, Math.max(0.05, analisis.gain) * (planStrip.gainAdaptifSkala ?? 1))
        if (gainAdaptif !== null) {
          gainBerjalan = gainBerjalan === null
            ? gainAdaptif
            : gainAdaptif
        }
        let planPakai = gainBerjalan === null ? planStrip : { ...planStrip, alphaGain: gainBerjalan }
        // Garis neon melintasi ROI: poles merusak garisnya, reverse
        // robust + alpha lembut saja (lihat prosesExact).
        if (strukturTerang) {
          planPakai = pilihPlanStrukturWatermark(frame, rw, planPakai)
        } else {
          planPakai = pilihPlanFrameWatermark(frame, rw, planPakai)
        }
        applyReverseAlphaToFrame(frame, rw, planPakai)
        for (let putaran = 0; putaran < (planPakai.polesPutaran ?? 1); putaran++) {
          if (planPakai.polesOutline !== false && (!strukturTerang || planPakai.polesOutline === true)) inpaintOutlineSiluetPadaFrame(frame, rw, planPakai, planPakai.polesKuat)
          if (planPakai.polesContour !== false && (!strukturTerang || planPakai.polesContour === true)) repairContourPadaFrame(frame, rw, planPakai)
        }
        if (!encode.stdin.write(frame)) {
          await new Promise<void>((r) => encode.stdin.once('drain', () => r()))
        }
      }
    }
    encode.stdin.end()
    const [kodeDecode, kodeEncode] = await Promise.all([tungguDecode, tungguEncode])
    if (kodeDecode !== 0) throw new Error(`decode strip keluar dengan kode ${kodeDecode}: ${stderr.slice(-300)}`)
    if (kodeEncode !== 0) throw new Error(`encode strip keluar dengan kode ${kodeEncode}: ${stderr.slice(-300)}`)
  } finally {
    clearTimeout(timer)
  }
}

export interface SampelPlanWatermark {
  detik: number
  plan: FramePlan
}

const alphaSkalaCache = new Map<string, Float32Array>()

function planSkala(plan: FramePlan, x: number, y: number, size: number): FramePlan {
  if (size === plan.width) return { ...plan, x, y }
  const kunci = `${plan.width}->${size}`
  let alphaMap = alphaSkalaCache.get(kunci)
  if (!alphaMap) {
    alphaMap = resampleAlphaBilinear(plan.alphaMap, plan.width, plan.height, size, size)
    alphaSkalaCache.set(kunci, alphaMap)
  }
  return {
    x, y, width: size, height: size, alphaMap, alphaGain: plan.alphaGain,
    blurResidual: plan.blurResidual,
    blurResidualRadius: plan.blurResidualRadius,
    blurResidualMix: plan.blurResidualMix,
  }
}

/**
 * Plan watermark pada waktu `detik` dari sampel-sampel deteksi berkala.
 * Gerakan Ken Burns/parallax halus -> posisi+ukuran diinterpolasi linear
 * antar sampel. Lompatan besar = potongan scene: jangan interpolasi
 * melintasi potongan, pakai sampel terdekat.
 */
export function planWatermarkPadaWaktu(
  sampel: SampelPlanWatermark[],
  detik: number,
): FramePlan | null {
  if (!sampel.length) return null
  if (detik <= sampel[0].detik) return sampel[0].plan
  const akhir = sampel[sampel.length - 1]
  if (detik >= akhir.detik) return akhir.plan
  let i = 0
  while (i < sampel.length - 1 && sampel[i + 1].detik < detik) i++
  const a = sampel[i]
  const b = sampel[i + 1]
  const lompatan = Math.abs(b.plan.x - a.plan.x) + Math.abs(b.plan.y - a.plan.y)
    + Math.abs(b.plan.width - a.plan.width) * 2
  if (lompatan > 48) return detik - a.detik <= b.detik - detik ? a.plan : b.plan
  const f = b.detik > a.detik ? (detik - a.detik) / (b.detik - a.detik) : 0
  const size = Math.max(8, Math.round(a.plan.width + (b.plan.width - a.plan.width) * f))
  return planSkala(
    a.plan,
    Math.round(a.plan.x + (b.plan.x - a.plan.x) * f),
    Math.round(a.plan.y + (b.plan.y - a.plan.y) * f),
    size,
  )
}

/**
 * Jumlah titik sampel deteksi: mode biasa ~0,5 detik sekali; mode rapat
 * (geminiKhusus) ~0,25 detik sekali supaya sisa watermark sesaat di satu
 * scene pun tertangkap verifikasi, dibatasi maksSampel.
 */
export function jumlahSampelPlanWatermark(durasiDetik: number, maksSampel: number, rapat = false): number {
  const durasi = Math.max(0, durasiDetik)
  return Math.max(3, Math.min(maksSampel, Math.ceil(durasi * (rapat ? 4 : 2)) + 1))
}

/**
 * Pool worker thread detektor watermark. Detektor sinkron memakan
 * 0,8-1,2 detik per sampel crop; sampling rapat geminiKhusus video
 * 15 detik = 61 titik deteksi + 61 verifikasi = menit-menitan bila
 * antre satu thread (insiden 27 Des 2026). Dengan 4 worker thread di
 * child process pembersih, tahap deteksi turun ~4x di VPS multi-core.
 * WM_DETECTOR_WORKERS=0/1 mematikan (deteksi sekuensial seperti lama).
 * Worker gagal dibuat -> jatuh ke deteksi sekuensial, bukan gagal total.
 */
const JUMLAH_WORKER_DETEKTOR = (() => {
  const n = Number(process.env.WM_DETECTOR_WORKERS)
  if (Number.isFinite(n)) return Math.max(0, Math.min(8, Math.floor(n)))
  return 4
})()

interface PekerjaDetektor {
  worker: Worker
  sibuk: boolean
  resolve: ((plan: FramePlan | null) => void) | null
}

let poolDetektor: PekerjaDetektor[] | null = null
let poolDetektorGagal = false
let idDeteksiBerikut = 1

function buatWorkerDetektor(pekerja: PekerjaDetektor): Worker {
  const berkasWorker = fileURLToPath(new URL('./watermarkDetectorWorker.ts', import.meta.url))
  const worker = new Worker(berkasWorker, { execArgv: ['--import', 'tsx'] })
  worker.on('message', (msg: any) => {
    const resolve = pekerja.resolve
    pekerja.resolve = null
    pekerja.sibuk = false
    if (!resolve) return
    if (!msg?.plan) return resolve(null)
    resolve({
      x: msg.plan.x,
      y: msg.plan.y,
      width: msg.plan.width,
      height: msg.plan.height,
      alphaGain: msg.plan.alphaGain,
      blurResidual: msg.plan.blurResidual,
      alphaMap: new Float32Array(msg.plan.alphaMap),
    })
  })
  worker.on('error', () => {
    poolDetektorGagal = true
    const resolve = pekerja.resolve
    pekerja.resolve = null
    pekerja.sibuk = false
    resolve?.(null)
  })
  return worker
}

function ambilPoolDetektor(): PekerjaDetektor[] | null {
  if (JUMLAH_WORKER_DETEKTOR < 2 || poolDetektorGagal) return null
  if (poolDetektor) return poolDetektor
  try {
    poolDetektor = Array.from({ length: JUMLAH_WORKER_DETEKTOR }, () => {
      const pekerja: PekerjaDetektor = { worker: null as unknown as Worker, sibuk: false, resolve: null }
      pekerja.worker = buatWorkerDetektor(pekerja)
      return pekerja
    })
    return poolDetektor
  } catch {
    poolDetektorGagal = true
    poolDetektor = null
    return null
  }
}

/** Tutup pool detektor (child process pembersih harus bisa exit). */
export async function tutupPoolDetektorWatermark(): Promise<void> {
  const pool = poolDetektor
  poolDetektor = null
  if (!pool) return
  await Promise.all(pool.map((p) => p.worker.terminate().catch(() => 0)))
}

/**
 * Deteksi plan satu frame lewat worker thread bebas; null bila pool
 * tidak tersedia/sibuk semua (pemanggil jatuh ke deteksi sekuensial).
 */
function deteksiPlanDiWorker(
  width: number,
  height: number,
  rgba: Uint8Array,
  framePenuh: boolean,
  timeoutMs = 25_000,
): Promise<FramePlan | null> | null {
  const pool = ambilPoolDetektor()
  if (!pool) return null
  const pekerja = pool.find((p) => !p.sibuk)
  if (!pekerja) return null
  pekerja.sibuk = true
  const salinan = rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength) as ArrayBuffer
  return new Promise<FramePlan | null>((resolve) => {
    let selesai = false
    // Detektor sinkron bisa menggantung pada frame patologis (insiden
    // scene 6 batch 26 live: child diam berjam tanpa kemajuan). Timeout
    // per sampel: worker di-terminate + diganti baru, sampel dilewati.
    const timer = setTimeout(() => {
      if (selesai) return
      selesai = true
      pekerja.resolve = null
      pekerja.sibuk = false
      pekerja.worker.terminate().catch(() => 0)
      try { pekerja.worker = buatWorkerDetektor(pekerja) } catch { poolDetektorGagal = true }
      resolve(null)
    }, timeoutMs)
    timer.unref?.()
    pekerja.resolve = (plan) => {
      if (selesai) return
      selesai = true
      clearTimeout(timer)
      pekerja.resolve = null
      pekerja.sibuk = false
      resolve(plan)
    }
    try {
      pekerja.worker.postMessage(
        { id: idDeteksiBerikut++, width, height, rgba: salinan, framePenuh },
        [salinan],
      )
    } catch {
      selesai = true
      clearTimeout(timer)
      pekerja.sibuk = false
      pekerja.resolve = null
      resolve(null)
    }
  })
}

/**
 * Watermark terbukti statis dari sampel awal: terdeteksi di >=70% titik
 * dan geometri plan (x/y/ukuran) menyimpang maks 2px antar-sampel.
 * Kasus Omni Flash biasa: sparkle Gemini diam di pojok yang sama
 * sepanjang video, jadi sampling rapat 61 titik tidak menambah bukti —
 * cukup sampel renggang + verifikasi renggang, dan sampling rapat
 * penuh hanya bila statis tidak terbukti atau verifikasi menemukan
 * sisa. Watermark bergerak (Shorts/affiliate scene) tidak lolos uji
 * ini dan tetap sampling rapat penuh.
 */
export function klasterPlanStatis(
  sampel: SampelPlanWatermark[],
): SampelPlanWatermark[] | null {
  if (sampel.length < 5) return null
  // Klaster geometri terbesar (toleransi jitter detektor 8px): frame
  // anime/aksi sibuk membuat detektor miss di sebagian titik dan
  // geometri plan jitter beberapa px — syarat lama (cakupan >=70% +
  // deviasi <=2px) hampir tidak pernah terpicu di video nyata, jadi
  // jalur adaptif jatuh lagi ke sampling rapat 61+61 (insiden
  // 27 Des 2026, tahap bersih Omni tetap >31 detik sesudah fix
  // paralel). Klaster dominan >=5 sampel dan >=60% yang terdeteksi
  // cukup bukti statis; verifikasi akhir tetap jadi jaring pengaman.
  let terbaik: SampelPlanWatermark[] = []
  for (const acuan of sampel) {
    const klaster = sampel.filter((s) =>
      Math.abs(s.plan.x - acuan.plan.x) <= 8 &&
      Math.abs(s.plan.y - acuan.plan.y) <= 8 &&
      Math.abs(s.plan.width - acuan.plan.width) <= 8 &&
      Math.abs(s.plan.height - acuan.plan.height) <= 8,
    )
    if (klaster.length > terbaik.length) terbaik = klaster
  }
  if (terbaik.length < 5 || terbaik.length / sampel.length < 0.6) return null
  return terbaik
}

export function planWatermarkStatis(
  sampel: SampelPlanWatermark[],
  jumlahTitik: number,
): boolean {
  if (jumlahTitik < 3) return false
  return klasterPlanStatis(sampel) !== null
}

/** Batas sampel rapat geminiKhusus (30 detik × 4/detik + 1). */
export const MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS = 121
/** Maks lintasan exact geminiKhusus (1 awal + ulang selama sisa >= 1). */
export const MAKS_LINTASAN_GEMINI_KHUSUS = 4

/**
 * Deteksi plan berkala (paralel 4) untuk watermark yang bergerak
 * mengikuti gambar scene (Shorts Studio: gambar Gemini per scene
 * di-zoom/pan/parallax, jadi sparkle kanan-bawah ikut bergerak+berubah
 * ukuran — satu plan tetap tidak pernah menutupinya). `rapat` =
 * geminiKhusus: ~0,25 detik sekali untuk deteksi + verifikasi akhir.
 */
async function sampelPlanBergerak(
  inFile: string,
  info: ProbeInfo,
  maksSampel = 60,
  rapat = false,
): Promise<SampelPlanWatermark[]> {
  const durasi = Math.max(0, info.duration)
  const jumlah = jumlahSampelPlanWatermark(durasi, maksSampel, rapat)
  const waktu: number[] = []
  for (let i = 0; i < jumlah; i++) {
    const t = durasi > 0 ? (durasi * i) / Math.max(1, jumlah - 1) : 0
    waktu.push(Math.min(Math.max(0, t), Math.max(0, durasi - 0.1)))
  }
  const hasil: (SampelPlanWatermark | null)[] = new Array(waktu.length).fill(null)
  let berikut = 0
  // Deteksi skala-turun sisi-pendek-720 persis jalur statis: frame penuh
  // 1080x1920 terukur 13-41 detik per deteksi pada latar kain putih
  // (scene 1 batch 40 Dracin) sehingga sampling rapat 61 titik macet
  // melewati deadline 600 detik. Di skala 720 deteksi ~1 detik dan plan
  // diskalakan naik + di-snap katalog bila dekat, sama seperti statis.
  const targetSkala = lebarTargetDeteksiSkalaWatermark(info.width, info.height)
  const katalogPlan = targetSkala
    ? await buatPlanKatalogGemini(info.width, info.height).catch(() => null)
    : null
  const pekerja = async () => {
    for (;;) {
      const i = berikut++
      if (i >= waktu.length) return
      const frame = await ambilFrameRgba(inFile, waktu[i], info)
      if (!frame) continue
      let plan: FramePlan | null = null
      if (targetSkala) {
        const kecil = turunkanFrame(frame, info.width, info.height, targetSkala)
        const planKecil = await (deteksiPlanDiWorker(kecil.width, kecil.height, new Uint8Array(kecil.data), true, 12_000)
          ?? buatPlanDariFrame(kecil.width, kecil.height, new Uint8Array(kecil.data), { framePenuh: true }).catch(() => null))
        if (planKecil) {
          const skala = info.width / kecil.width
          plan = snapPlanKeKatalogWatermark(planSkala(
            planKecil,
            Math.round(planKecil.x * skala),
            Math.round(planKecil.y * skala),
            Math.max(8, Math.round(planKecil.width * skala)),
          ), katalogPlan)
        }
      } else {
        plan = await (deteksiPlanDiWorker(info.width, info.height, frame, true, 12_000)
          ?? buatPlanDariFrame(info.width, info.height, frame, { framePenuh: true }).catch(() => null))
      }
      if (plan) hasil[i] = { detik: waktu[i], plan }
      await new Promise<void>((r) => setImmediate(r))
    }
  }
  const jumlahPekerja = Math.min(Math.max(4, JUMLAH_WORKER_DETEKTOR), waktu.length)
  await Promise.all(Array.from({ length: jumlahPekerja }, pekerja))
  return hasil.filter((s): s is SampelPlanWatermark => !!s)
}

/**
 * Plan lintasan ulang geminiKhusus dari sampel SISA verifikasi: hanya
 * diterapkan di jendela ±0,5 detik sekitar sampel sisa (plan sampel
 * terdekat), bukan ke semua frame — satu sisa terisolasi (scene tertentu
 * / false-positive outline) tidak boleh menggelapkan pojok sepanjang
 * video. Sisa yang ternyata masih ada di luar jendela ditangkap lagi
 * oleh verifikasi rapat lintasan berikutnya.
 */
export function planSisaPadaWaktu(
  sampelSisa: SampelPlanWatermark[],
  detik: number,
): FramePlan | null {
  let terdekat: SampelPlanWatermark | null = null
  for (const s of sampelSisa) {
    if (Math.abs(s.detik - detik) > 0.5) continue
    if (!terdekat || Math.abs(s.detik - detik) < Math.abs(terdekat.detik - detik)) terdekat = s
  }
  return terdekat?.plan ?? null
}

/**
 * Region blur lebar fallback seam-area. Insiden 1 Jan 2027 (Omni Flash
 * portrait 720x1280): region lama hanya diperluas satu lebar katalog
 * dari posisi katalog 48@(640,1200) -> kotak 128x128 di (592,1152),
 * padahal sparkle Omni nyata 48@(576,1136) — ujung atas/kiri sparkle
 * menonjol 16px keluar kotak dan tepinya keras, hasil acak-acakan.
 * Region sekarang adalah gabungan perluasan katalog DAN geometri Omni
 * dikenal ditambah margin di luar feather, jadi sparkle tertutup penuh
 * oleh bagian blur yang opak; feather di tepi atas/kiri menghilangkan
 * garis kotak keras (tepi kanan/bawah menempel tepi frame).
 */
export function regionBlurLebarWatermark(
  width: number,
  height: number,
  katalog: { x: number; y: number; width: number; height: number },
): { x: number; y: number; width: number; height: number; feather: number } {
  const feather = Math.max(12, Math.round(Math.min(width, height) / 30))
  let x = katalog.x - katalog.width
  let y = katalog.y - katalog.height
  const rasio = width / height
  if (rasio >= 0.5 && rasio <= 0.65) {
    const size = Math.round(width / 15)
    if (size >= 32 && size <= 96) {
      const margin = feather + Math.round(size / 3)
      x = Math.min(x, Math.round(width * 0.8) - margin)
      y = Math.min(y, Math.round(height * (1136 / 1280)) - margin)
    }
  }
  x = Math.max(0, x)
  y = Math.max(0, y)
  return { x, y, width: width - x, height: height - y, feather }
}

export interface RegionBlurWatermark {
  x: number
  y: number
  width: number
  height: number
  feather: number
  /** Feather keempat sisi (region tidak menempel tepi frame). */
  featherSemuaSisi?: boolean
}

/**
 * Region blur fallback untuk geometri sparkle yang DIKENAL (plan
 * statis terdeteksi/Omni): hanya area sparkle + margin, feather
 * semua sisi, sparkle di zona opak. Blur lebar 184x184 sampai tepi
 * frame menyisakan blob terang samar besar (keluhan pengguna 1 Jan
 * 2027 sesudah PR #295); inpaint/delogo/harmonik atas area yang sama
 * terukur lebih buruk di scene garis neon (MAE ROI 19,6-41 vs blur
 * 36, garis putus/smear), jadi fallback terakhir tetap blur tapi
 * sekecil yang menutup sparkle. Mode bergerak posisi tak dikenal
 * tetap blur lebar.
 */
export function regionBlurSparkleWatermark(
  frameWidth: number,
  frameHeight: number,
  plan: { x: number; y: number; width: number; height: number },
): RegionBlurWatermark {
  const feather = Math.max(12, Math.round(plan.width / 2))
  const margin = feather + Math.round(plan.width / 3)
  const x = Math.max(0, plan.x - margin)
  const y = Math.max(0, plan.y - margin)
  const x2 = Math.min(frameWidth, plan.x + plan.width + margin)
  const y2 = Math.min(frameHeight, plan.y + plan.height + margin)
  return {
    x, y, width: x2 - x, height: y2 - y, feather,
    featherSemuaSisi: x2 < frameWidth && y2 < frameHeight,
  }
}

/** Fallback seam-area: timpa region katalog kanan-bawah dengan blur. */
async function prosesBlurRegion(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
  normalisasiAudio = false,
  lebar = false,
  regionOverride?: RegionBlurWatermark,
): Promise<void> {
  const cfg = detectWatermarkConfig(info.width, info.height)
  const katalog = calculateWatermarkPosition(info.width, info.height, cfg)
  // Mode bergerak: watermark bisa berada jauh dari posisi katalog karena
  // zoom/pan gambar scene, jadi pojok kanan-bawah ditutup lebih lebar
  // sampai tepi frame — watermark tertutup walau exact gagal total.
  const pos: RegionBlurWatermark = regionOverride ?? (lebar
    ? regionBlurLebarWatermark(info.width, info.height, katalog)
    : { ...katalog, feather: 0 })
  // boxblur=radius:power:chromaRadius:chromaPower — radius harus lebih kecil
  // dari setengah ukuran plane-nya, kalau tidak FFmpeg menolak encode
  // (Invalid argument). Region kecil (mis. 48x48 untuk video 320x568):
  // plane chroma yuv420p cuma 24x24, jadi chromaRadius 12 sudah terlalu
  // besar; batasi dari ukuran region, bukan angka tetap.
  const sisiTerkecil = Math.min(pos.width, pos.height)
  const radius = Math.max(1, Math.min(20, Math.round(pos.width / 3), Math.floor(sisiTerkecil / 2) - 1))
  const chromaRadius = Math.max(1, Math.min(12, radius, Math.floor(sisiTerkecil / 4) - 1))
  // Blur lebar di-feather di tepi atas/kiri (alpha naik 0->255 sejauh
  // feather px): tanpa ini overlay blur meninggalkan kotak bertepi
  // keras yang terlihat acak-acakan. Margin regionBlurLebarWatermark
  // memastikan sparkle berada di zona opak, bukan zona feather.
  const featherFilter = pos.feather > 0
    ? pos.featherSemuaSisi
      ? `,format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='255*min(1\\,min(min(X\\,Y)\\,min(${pos.width - 1}-X\\,${pos.height - 1}-Y))/${pos.feather})'`
      : `,format=yuva420p,geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='255*min(1\\,min(X\\,Y)/${pos.feather})'`
    : ''
  const filter = `[0:v]split=2[base][src];[src]crop=${pos.width}:${pos.height}:${pos.x}:${pos.y},boxblur=${radius}:1:${chromaRadius}:1${featherFilter}[bl];[base][bl]overlay=${pos.x}:${pos.y}[v]`
  const args = [
    '-y', '-protocol_whitelist', 'file,crypto,pipe', '-i', inFile,
    '-filter_complex', filter,
    '-map', '[v]',
    ...(info.hasAudio ? ['-map', '0:a?'] : []),
    '-c:v', 'libx264', '-threads', '4', '-preset', PRESET_ENCODE, '-crf', CRF_ENCODE, '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    ...(info.hasAudio
      ? normalisasiAudio
        ? ['-af', FILTER_NORMALISASI_AUDIO_AFFILIATE, '-c:a', 'aac', '-b:a', '160k']
        : ['-c:a', 'copy']
      : []),
    outFile,
  ]
  await jalankanProses('ffmpeg', ['-v', 'error', ...args])
}

/**
 * Lintasan khusus Gemini untuk watermark BERGERAK (Shorts Studio: gambar
 * scene berwatermark kena Ken Burns/parallax, sparkle ikut bergerak +
 * berubah ukuran). Satu plan statis tidak pernah cukup di sini — plan
 * diinterpolasi per frame dari sampel rapat, contour repair ikut jalan,
 * dan verifikasi akhir menyampel ulang hasil: detektor masih menemukan
 * plan pada hasil = sisa, lintasan berikutnya membersihkan sisa itu,
 * tetap ada sesudah lintasan terakhir = pojok ditutup blur lebar dengan
 * terverifikasi:false (jujur), bukan klaim bersih.
 */
async function bersihkanGeminiKhususBergerak(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
  dir: string,
  normalisasiAudio: boolean,
): Promise<CleanVideoResult> {
  const saringSample = (sampel: SampelPlanWatermark[]) =>
    sampel.filter((s) => s.plan.alphaGain >= 0.4)
  // Detektor adaptif tidak stabil antar-frame (ukuran/posisi melonjak
  // walau watermark bergerak halus) — interpolasi antar plan mentah
  // menciptakan ghost di posisi salah. Median per jendela ±1,5 detik
  // membuang outlier sambil mempertahankan drift Ken Burns asli.
  const haluskanMedian = (sampel: SampelPlanWatermark[]): SampelPlanWatermark[] => {
    const medianDari = (vals: number[]): number => {
      const urut = [...vals].sort((a, b) => a - b)
      return urut[Math.floor(urut.length / 2)]
    }
    return sampel.map((s) => {
      const tetangga = sampel.filter((o) => Math.abs(o.detik - s.detik) <= 1.5)
      if (tetangga.length < 3) return s
      const mx = Math.round(medianDari(tetangga.map((o) => o.plan.x)))
      const my = Math.round(medianDari(tetangga.map((o) => o.plan.y)))
      const mw = Math.round(medianDari(tetangga.map((o) => o.plan.width)))
      const mg = medianDari(tetangga.map((o) => o.plan.alphaGain))
      const planHalus = planSkala(s.plan, mx, my, Math.max(8, mw))
      return {
        detik: s.detik,
        plan: {
          ...planHalus, alphaGain: mg,
          blurResidual: true,
          blurResidualRadius: planHalus.blurResidualRadius ?? 3,
          blurResidualMix: planHalus.blurResidualMix ?? 0.7,
        },
      }
    })
  }
  // Verifikasi berbasis skor template pada frame hasil (bukan sekadar
  // detektor masih menjawab): sisa nyata = plan terdeteksi dengan skor
  // sparkle >= ambang pada frame itu sendiri.
  const hitungSisaSkor = async (file: string): Promise<number> => {
    const sampelVerifikasi = saringSample(await sampelPlanBergerak(file, info, 24, false))
    let sisa = 0
    for (const s of sampelVerifikasi) {
      const rgba = await ambilFrameRgba(file, s.detik, info)
      if (!rgba) continue
      if (skorTemplatePlanWatermark(rgba, info.width, s.plan) >= AMBANG_SKOR_TEMPLATE_WATERMARK) sisa++
    }
    return sisa
  }
  // Keputusan kecepatan (insiden Short #74 live: 92% berbelas menit):
  // sampel awal rapat penuh (interpolasi jarang terbukti meleset dan
  // menyisakan diamond di titik tengah antar-sampel), maksimal 2
  // lintasan, verifikasi akhir jarang (maks 24 titik) — detektor pada
  // hasil bersih kadang false-positive tepi, jadi sisa persisten = >=2.
  let sampel = haluskanMedian(saringSample(await sampelPlanBergerak(inFile, info, MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS, true)))
  if (sampel.length < 2) {
    await prosesBlurRegion(inFile, outFile, info, normalisasiAudio, true)
    const buffer = await fs.promises.readFile(outFile)
    if (!buffer.length) throw new Error('Hasil pembersihan blur bergerak kosong')
    const reason = `deteksi watermark bergerak hanya menemukan ${sampel.length} sampel, pojok ditutup blur lebar`
    return {
      buffer, applied: true, via: 'seam-area', reason,
      terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reason),
    }
  }
  const MAKS_LINTASAN_BERGERAK = 2
  let sumber = inFile
  let sisa: SampelPlanWatermark[] = sampel
  let jumlahSisaVerifikasi = sampel.length
  for (let lintasan = 1; lintasan <= MAKS_LINTASAN_BERGERAK; lintasan++) {
    const tujuan = lintasan === 1 ? outFile : path.join(dir, `bergerak${lintasan}.mp4`)
    await prosesExact(
      sumber, tujuan, info,
      (_i, detik) => planWatermarkPadaWaktu(sisa, detik),
      normalisasiAudio,
      true,
    )
    sumber = tujuan
    sisa = haluskanMedian(saringSample(await sampelPlanBergerak(sumber, info, MAKS_SAMPEL_RAPAT_GEMINI_KHUSUS, true)))
    jumlahSisaVerifikasi = await hitungSisaSkor(sumber)
    if (jumlahSisaVerifikasi < 2) break
  }
  const buffer = await fs.promises.readFile(sumber)
  if (!buffer.length) throw new Error('Hasil pembersihan bergerak kosong')
  const alasanDasar = `plan bergerak ${sampel.length} sampel + interpolasi per frame + contour, verifikasi akhir ${jumlahSisaVerifikasi} sampel sisa`
  if (jumlahSisaVerifikasi >= 2) {
    const tujuanBlur = path.join(dir, 'bergerak-blur.mp4')
    await prosesBlurRegion(sumber, tujuanBlur, info, normalisasiAudio, true)
    const bufferBlur = await fs.promises.readFile(tujuanBlur)
    if (!bufferBlur.length) throw new Error('Hasil pembersihan blur bergerak kosong')
    const reason = `${alasanDasar}; sisa terdeteksi sesudah lintasan terakhir, pojok ditutup blur lebar`
    return {
      buffer: bufferBlur, applied: true, via: 'seam-area', reason,
      terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reason),
    }
  }
  return {
    buffer, applied: true, via: 'gemini-exact',
    reason: `${alasanDasar}, verifikasi akhir bersih`,
    terverifikasi: true,
  }
}

/**
 * Mesin resmi menu Watermark Remover (bundle @pilio/gemini-watermark-remover
 * video-app + denoise FDnCNN ONNX) via SDK Node produksi paket yang sama —
 * jalur yang terbukti bersih di menu, termasuk landscape yang detektor
 * lokalnya tidak reliabel. Dijalankan lewat Chromium headless Playwright
 * (dependensi `playwright`); browser tidak tersedia / engine menolak /
 * timeout → null dan pemanggil jatuh ke jalur lokal. Semaphore slot
 * berbasis direktori membatasi maks 2 Chromium bersamaan antar-proses.
 * Matikan dengan WM_ENGINE_RESMI=0.
 */
const ENGINE_SEMAPHORE_DIR = path.join(os.tmpdir(), 'arkx-wm-engine-semaphore')
/** Target user: render Nexabot ~43s + bersih maks ~60s. Engine resmi
 *  adalah FALLBACK sesudah jalur lokal, jadi tidak boleh menggantung
 *  menit-menitan (insiden job #2166: timeout 25 menit + antre slot
 *  10 menit membuat finalisasi terlihat PROCESSING >4m30s padahal
 *  upstream sudah selesai dan lane kosong). Lewat batas ini engine
 *  menyerah dan pemanggil memakai hasil lokal yang sudah ada. */
export const WM_ENGINE_TIMEOUT_MS = Math.max(10_000, Number(process.env.WM_ENGINE_TIMEOUT_MS) || 240_000)
export const WM_ENGINE_SLOT_WAIT_MS = Math.max(1_000, Number(process.env.WM_ENGINE_SLOT_WAIT_MS) || 300_000)
/** Batas keras cleaning geminiKhusus (insiden #2167): fix f9c8e7a hanya
 *  membatasi engine DI DALAM child, tapi antre slot child tanpa batas dan
 *  child boleh hidup BATAS_PROSES_MS*3 = 30 menit, jadi finalisasi tetap
 *  menggantung >4 menit. Sekarang slot + child dibatasi total <=45 detik. */
export const WM_CHILD_SLOT_WAIT_MS = Math.max(1_000, Number(process.env.WM_CHILD_SLOT_WAIT_MS) || 300_000)
export const WM_CHILD_TIMEOUT_MS = Math.max(10_000, Number(process.env.WM_CHILD_TIMEOUT_MS) || 600_000)
async function acquireEngineSlot(maksTungguMs: number = WM_ENGINE_SLOT_WAIT_MS): Promise<string | null> {
  // Direktori induk semaphore WAJIB dibuat dulu: tanpa ini mkdir slot
  // selalu gagal ENOENT dan pemanggil menunggu sia-sia sampai deadline
  // (terukur 30 Des 2026: fallback seam-area bersih 92-95 detik, ~82
  // detiknya habis menunggu slot yang tidak akan pernah didapat).
  await fs.promises.mkdir(ENGINE_SEMAPHORE_DIR, { recursive: true }).catch(() => {})
  const deadline = Date.now() + Math.max(0, Math.min(WM_ENGINE_SLOT_WAIT_MS, maksTungguMs))
  for (;;) {
    for (let i = 0; i < 2; i++) {
      const slot = path.join(ENGINE_SEMAPHORE_DIR, `slot-${i}-${process.pid}`)
      try {
        await fs.promises.mkdir(slot, { recursive: false })
        return slot
      } catch { /* slot penuh / milik proses lain — coba slot berikut */ }
    }
    // Slot basi dari proses mati: direktori kosong tanpa heartbeat file
    // dibersihkan pelan-pelan supaya tidak mengunci selamanya.
    try {
      const isi = await fs.promises.readdir(ENGINE_SEMAPHORE_DIR).catch(() => [])
      for (const nama of isi) {
        const p = path.join(ENGINE_SEMAPHORE_DIR, nama)
        const st = await fs.promises.stat(p).catch(() => null)
        if (st && Date.now() - st.mtimeMs > 30 * 60 * 1000) await fs.promises.rm(p, { recursive: true, force: true }).catch(() => {})
      }
    } catch { /* abaikan */ }
    if (Date.now() > deadline) return null
    await new Promise((r) => setTimeout(r, 2000))
  }
}

let chromiumEnginePromise: Promise<boolean> | null = null
function chromiumEngineTersedia(): Promise<boolean> {
  if (!chromiumEnginePromise) {
    chromiumEnginePromise = (async () => {
      try {
        const pw: any = await import('playwright').catch(() => null)
        const exe = pw?.chromium?.executablePath?.()
        return !!exe && fs.existsSync(exe)
      } catch {
        return false
      }
    })()
  }
  return chromiumEnginePromise
}

async function bersihkanDenganEngineResmi(
  inFile: string,
  outFile: string,
  info: ProbeInfo,
  sisaBudgetMs: number = WM_ENGINE_SLOT_WAIT_MS + WM_ENGINE_TIMEOUT_MS,
): Promise<Buffer | null> {
  if (process.env.WM_ENGINE_RESMI === '0') return null
  // Engine adalah fallback di dalam child berbatas WM_CHILD_TIMEOUT_MS:
  // jangan mulai bila sisa budget tidak cukup untuk slot + engine +
  // probe, karena child akan dibunuh SIGKILL di tengah (insiden dracin
  // 28 Des 2026: semua scene "child pembersih keluar null") dan hasil
  // lokal yang sudah ada ikut hilang.
  if (sisaBudgetMs < 8_000) return null
  // Preflight Chromium: engine resmi butuh browser Playwright. Bila
  // executable-nya tidak terpasang di server, launch SDK retry
  // puluhan detik lalu gagal — lewati engine seketika dan pakai
  // fallback lokal (hasil sama seperti selama ini, tanpa menunggu).
  if (!(await chromiumEngineTersedia())) {
    console.warn('[wm-engine] Chromium Playwright tidak terpasang — engine dilewati, fallback jalur lokal')
    return null
  }
  // Antre slot maks 10 detik: engine hanya fallback, menunggu lebih
  // lama dari itu lebih mahal daripada langsung blur seam-area.
  const slot = await acquireEngineSlot(Math.min(sisaBudgetMs - 8_000, 10_000))
  if (!slot) {
    console.warn('[wm-engine] semaphore engine penuh >10 detik — fallback jalur lokal')
    return null
  }
  try {
    // Import dinamis: paket SDK + playwright bersifat opsional saat runtime.
    const sdk: any = await import('@pilio/gemini-watermark-remover/video').catch(() => null)
    if (!sdk?.removeVideoWatermarkFromFile) {
      console.warn('[wm-engine] SDK video tidak tersedia — fallback jalur lokal')
      return null
    }
    const tEngine = Date.now()
    const hasil: any = await sdk.removeVideoWatermarkFromFile(inFile, {
      outputPath: outFile,
      // sisaBudgetMs sudah budget total pemanggil (maks 90 detik dari
      // jalur geminiKhusus); jangan kurangi lagi WM_ENGINE_SLOT_WAIT_MS
      // (300 detik) — itu membuat timeout engine selalu mentok 5 detik.
      timeoutMs: Math.max(5_000, Math.min(WM_ENGINE_TIMEOUT_MS, sisaBudgetMs - 8_000)),
    })
    console.warn(`[wm-engine] engine resmi selesai ${Date.now() - tEngine}ms`)
    let buffer: Buffer | null = null
    if (hasil?.buffer?.length) buffer = Buffer.from(hasil.buffer)
    else if (fs.existsSync(outFile)) buffer = await fs.promises.readFile(outFile)
    if (!buffer?.length) return null
    // Dimensi harus sama dengan input (engine tidak boleh mengubah kanvas).
    const tmpProbe = path.join(path.dirname(outFile), 'engine-probe.mp4')
    await fs.promises.writeFile(tmpProbe, buffer)
    try {
      const probe = await probeVideo(tmpProbe)
      if (probe.width !== info.width || probe.height !== info.height) {
        console.warn(`[wm-engine] dimensi output berubah ${probe.width}x${probe.height} != ${info.width}x${info.height} — ditolak`)
        return null
      }
    } finally {
      await fs.promises.rm(tmpProbe, { force: true }).catch(() => {})
    }
    return buffer
  } catch (e: any) {
    console.warn('[wm-engine] engine resmi gagal — fallback jalur lokal:', String(e?.message || e).slice(0, 200))
    return null
  } finally {
    await fs.promises.rm(slot, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Bukti frame untuk hasil engine resmi: engine yang selesai tanpa error
 * BUKAN bukti bersih (dulu langsung `terverifikasi:true` hanya dari
 * dimensi output yang sama — klaim palsu bila engine menyisakan sparkle
 * sebagian). Skor template frame hasil pada plan yang diketahui +
 * pencarian sparkle kuadran kanan-bawah (jalur bergerak, posisi tidak
 * tetap) harus sama-sama di bawah ambang, dan tidak boleh negatif besar
 * (diamond hitam overshoot), persis kriteria lintasan exact lokal.
 */
async function verifikasiFrameHasilEngine(
  file: string,
  info: ProbeInfo,
  titikSampel: number[],
  plans: FramePlan[],
  cariSparkle: boolean,
): Promise<{ ok: boolean; detail: string }> {
  let skorSisa = -Infinity
  let skorTemuan = -Infinity
  let terbaca = 0
  const frameHasil = await Promise.all(
    titikSampel.slice(1, 3).map((t) => ambilFrameRgba(file, t, info)),
  )
  for (const rgba of frameHasil) {
    if (!rgba) continue
    terbaca++
    for (const plan of plans) {
      skorSisa = Math.max(skorSisa, skorTemplatePlanWatermark(rgba, info.width, plan))
    }
    if (cariSparkle) {
      const temuan = cariKandidatTemplateSparkle(rgba, info.width, info.height)
      if (temuan) skorTemuan = Math.max(skorTemuan, temuan.skor)
    }
  }
  const ok = terbaca > 0 &&
    skorSisa < AMBANG_SKOR_TEMPLATE_WATERMARK && skorSisa > -25 &&
    skorTemuan < AMBANG_SKOR_TEMPLATE_WATERMARK
  return {
    ok,
    detail: `verifikasi frame engine: ${terbaca} frame, sisa ${Number.isFinite(skorSisa) ? skorSisa.toFixed(0) : '?'}${cariSparkle ? `, temuan sparkle ${Number.isFinite(skorTemuan) ? skorTemuan.toFixed(0) : 'tidak ada'}` : ''}`,
  }
}

/**
 * Bersihkan HANYA bila buffer adalah video; jenis lain (musik, gambar, ...)
 * dikembalikan apa adanya tanpa menyentuh FFmpeg. Dipakai jalur simpan
 * hasil relay NexaBot (`/save`, `/veo/save`) supaya semua hasil video
 * Animasi otomatis bersih, sementara hasil non-video tidak berubah.
 */
export interface OpsiBersihWatermark {
  normalisasiAudio?: boolean
  /** Watermark bergerak mengikuti gambar (Shorts Studio): deteksi plan
   *  berkala + interpolasi, bukan satu plan tetap untuk semua frame. */
  bergerak?: boolean
  /** Remover khusus Gemini Affiliate: sampling rapat, exact + contour
   *  repair per frame, plan katalog paksa bila deteksi miss, lintasan
   *  ulang bila sisa >= 1, verifikasi akhir rapat; seam/blur/sisa =
   *  terverifikasi:false + peringatan (bukan klaim bersih). Mengimplikasikan
   *  bergerak. */
  geminiKhusus?: boolean
  /** Pembatalan deadline pemanggil SAJA: menghentikan antre slot /
   *  membunuh child pembersih. Tidak mengubah ambang, geometri, plan,
   *  atau fallback cleaning apa pun (cleaner terkunci). */
  signal?: AbortSignal
}

export async function cleanVideoIfVideo(
  input: Buffer,
  mimeType: string,
  ext: string,
  opts?: OpsiBersihWatermark,
): Promise<CleanVideoResult> {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase()
  const e = (ext || '').toLowerCase().replace(/^\./, '')
  const isVideo = mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(e)
  if (!isVideo) {
    return { buffer: input, applied: false, via: 'none', reason: 'bukan video' }
  }
  return cleanVideoWatermark(input, opts)
}

/**
 * Bersihkan watermark dari satu buffer video MP4. Urutan: exact Gemini
 * (plan dari frame sampel di awal/tengah/akhir) -> fallback blur region
 * katalog. Selalu mengembalikan buffer yang bisa diputar; `applied=false`
 * hanya bila kedua jalur gagal menyiapkan output (buffer asli utuh).
 */
async function cleanVideoWatermarkInternal(
  input: Buffer,
  opts?: OpsiBersihWatermark,
): Promise<CleanVideoResult> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'arkx-wm-'))
  const inFile = path.join(dir, 'in.mp4')
  const outFile = path.join(dir, 'out.mp4')
  try {
    await fs.promises.writeFile(inFile, input)
    const info = await probeVideo(inFile)

    if (opts?.geminiKhusus) {
      const tMulaiKhusus = Date.now()
      const sisaBudgetChild = () => WM_CHILD_TIMEOUT_MS - (Date.now() - tMulaiKhusus) - 2_000
      // ── Remover khusus Gemini: LOGIKA MENU WATERMARK REMOVER ──────
      // Deteksi plan dari frame nyata (sampel menu detectGeminiInVideo:
      // frame pertama + t=durasi*i/5 i=1..4), reverse-alpha + contour
      // repair per frame, SELESAI. Dua deviasi server lama terbukti
      // merusak hasil Drama Cina 1080x1920 (27 Des 2026, frame
      // gabungan 90 detik: sparkle putih utuh sebagian scene, diamond
      // hitam posisi salah scene lain, panel tetap klaim bersih):
      //  1. Deteksi crop setengah frame (menu: frame penuh) mengubah
      //     konfigurasi katalog detektor -> plan gain 0,1/posisi
      //     meleset di 1080p. Sekarang framePenuh persis menu.
      //  2. Plan PERTAMA langsung dipakai + terverifikasi:true tanpa
      //     bukti: detektor kadang memilih kandidat varian 20260520
      //     96@(804,1644) padahal sparkle nyata 76@(862,1702).
      //     Sekarang semua kandidat sampel dinilai skor template
      //     sparkle lintas semua frame sampel (lihat di bawah);
      //     kandidat palsu terbukti skor <= +10, nyata >= +44. Bila
      //     semua kandidat rendah, pencarian template diamond di
      //     kuadran kanan-bawah menemukan geometri sparkle nyata.
      //     Sesudah exact, skor template hasil diperiksa: sisa
      //     sparkle / diamond hitam = terverifikasi:false, bukan
      //     klaim bersih. Reverse-alpha+contour tidak berubah.
      // Pemilihan plan diperketat (insiden live 27 Des 2026: Animasi &
      // Drama Cina hasil tetap berwatermark padahal log klaim bersih).
      // Detektor adaptif memilih ukuran berbeda antar-sampel untuk
      // sparkle yang sama (72@(864,1704) skor 47-64 vs 84@(858,1702)
      // skor 53 pada frame mentah 1080x1920) — skor tertinggi di SATU
      // frame memenangkan ukuran salah dan reverse-alpha menyisakan
      // outline diamond. Sekarang setiap kandidat dinilai lintas semua
      // frame sampel (geometri statis yang benar menjelaskan sparkle di
      // semua frame), dan geometri yang menyebar jauh antar-sampel
      // diperlakukan sebagai watermark bergerak (Shorts/Ken Burns).
      const titikSampel = [0, ...[1, 2, 3, 4].map((i) => Math.min(Math.max(0, info.duration - 0.1), (info.duration * i) / 5))]
      // Verifikasi hasil lebih rapat dari sampel deteksi: outline
      // terburuk video pangeran candi 2 Jan 2027 ada di 7,5-10,5 dtk
      // (residu tepi -3,5..-7,9) di antara titik lama 6/9/12 dan
      // lolos gerbang |tepi|<=8. Fraksi ini menangkap 7,5 & 9,75
      // pada video 15 detik; gerbang bayang diketatkan ke
      // |tepi|<=6 & |inti|<=10 di kedua jalur verifikasi.
      const titikVerifikasi = [0.2, 0.35, 0.5, 0.65, 0.8]
        .map((f) => Math.min(Math.max(0, info.duration - 0.1), info.duration * f))
      // Sampel deteksi PARALEL (insiden dracin 28 Des 2026): 5 frame
      // penuh 1080x1920 dideteksi sekuensial = 26,6 detik terukur,
      // encode strip 12 detik, total child melewati batas 40 detik dan
      // dibunuh SIGKILL ("child pembersih keluar null") di semua scene.
      // Pool detektor 4 worker memang ada untuk ini; urutan sampel
      // dipertahankan dari hasil Promise.all.
      const katalogPlan = await buatPlanKatalogGemini(info.width, info.height).catch(() => null)
      // Jalur cepat geometri Omni dikenal (portrait): posisi sparkle
      // Omni Flash portrait tetap (720p 48@(576,1136), 1080p
      // 72@(864,1704), terbukti di semua batch 39/40 + job tunggal).
      // Deteksi 5 sampel adalah tahap termahal dan patologis pada
      // latar terang/tekstur (batch 40 scene 2-6 finishing ulang
      // paralel: cleaner >6 menit di deteksi, padahal encode exact
      // ~15-35 detik). Coba geometri dikenal dulu dengan bukti gain
      // adaptif >=3 frame + verifikasi hasil yang sama ketatnya;
      // gagal = jatuh ke deteksi penuh di bawah, bukan klaim bersih.
      const planOmniCepat = planGeometriOmniWatermark(info.width, info.height, katalogPlan)
      if (planOmniCepat) {
        const frameCepat = await Promise.all(titikSampel.slice(1, 4).map((t) => ambilFrameRgba(inFile, t, info)))
        const gainCepat = frameCepat
          .filter((f): f is Uint8Array => !!f)
          .map((f) => estimasiGainAdaptifFrameWatermark(f, info.width, planOmniCepat))
          .filter((g): g is number => g !== null)
        const gainMedianCepat = gainCepat.length
          ? [...gainCepat].sort((a, b) => a - b)[Math.floor(gainCepat.length / 2)]
          : 0
        // Latar sangat terang: estimator gain bisa null/rendah karena
        // (255-bg) kecil, padahal sparkle ada. Bukti alternatif: skor
        // template mentah di geometri dikenal >= ambang di >=2 frame.
        const skorMentahCepat = frameCepat
          .filter((f): f is Uint8Array => !!f)
          .map((f) => skorTemplatePlanWatermark(f, info.width, planOmniCepat))
        const buktiTemplateCepat = skorMentahCepat.filter((v) => v >= AMBANG_SKOR_TEMPLATE_WATERMARK).length >= 2
        console.warn(`[wm-cepat] bukti geometri Omni gainMedian=${gainMedianCepat.toFixed(2)} nGain=${gainCepat.length} skorMentah=${skorMentahCepat.map((v) => v.toFixed(0)).join(',')} buktiTemplate=${buktiTemplateCepat}`)
        if (true) {
          for (const [iCepat, skalaCepat] of [1, 1.1, 0.92].entries()) {
            if (iCepat > 0 && sisaBudgetChild() < 16_000) break
            const planCepat: FramePlan = { ...planOmniCepat, alphaGain: gainMedianCepat, gainAdaptifSkala: skalaCepat }
            const outCepat = iCepat === 0 ? outFile : path.join(dir, `gemini-cepat${iCepat}.mp4`)
            await prosesExactStrip(inFile, outCepat, info, planCepat, !!opts?.normalisasiAudio)
            const bufferCepat = await fs.promises.readFile(outCepat)
            if (!bufferCepat.length) continue
            let sisaCepat = -Infinity
            let ringCepat = -Infinity
            let tepiCepat = 0
            let intiCepat = 0
            let residuKuatCepat = 0
            let gainSisaMaksCepat = -Infinity
            let gainSisaMinCepat = Infinity
            let strukturCepat = false
            let frameTerbacaCepat = 0
            const frameHasilCepat = await Promise.all(titikVerifikasi.map((t) => ambilFrameRgba(outCepat, t, info)))
            for (const rgbaHasil of frameHasilCepat) {
              if (!rgbaHasil) continue
              frameTerbacaCepat++
              sisaCepat = Math.max(sisaCepat, skorTemplatePlanWatermark(rgbaHasil, info.width, planCepat))
              ringCepat = Math.max(ringCepat, skorOutlineRingPlanWatermark(rgbaHasil, info.width, info.height, planCepat))
              const gainSisa = skorGainSisaRobustWatermark(rgbaHasil, info.width, planCepat)
              if (gainSisa) {
                gainSisaMaksCepat = Math.max(gainSisaMaksCepat, gainSisa.gain)
                gainSisaMinCepat = Math.min(gainSisaMinCepat, gainSisa.gain)
                if (gainSisa.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK) strukturCepat = true
              }
              const residu = skorResiduOutlineWatermark(rgbaHasil, info.width, info.height, planCepat)
              tepiCepat = Math.max(tepiCepat, Math.abs(residu.tepi))
              intiCepat = Math.max(intiCepat, Math.abs(residu.inti))
              const salinanHasil = new Uint8Array(rgbaHasil)
              if (repairContourPadaFrame(salinanHasil, info.width, planCepat)) {
                let deltaSum = 0
                for (let py = planCepat.y; py < planCepat.y + planCepat.height; py++) {
                  for (let px = planCepat.x; px < planCepat.x + planCepat.width; px++) {
                    const idx = (py * info.width + px) * 4
                    deltaSum += Math.abs(salinanHasil[idx] - rgbaHasil[idx]) +
                      Math.abs(salinanHasil[idx + 1] - rgbaHasil[idx + 1]) +
                      Math.abs(salinanHasil[idx + 2] - rgbaHasil[idx + 2])
                  }
                }
                if (deltaSum / (planCepat.width * planCepat.height * 3) >= 1.2) residuKuatCepat++
              }
            }
            // Bukti robust khusus struktur terang melintasi ROI
            // (garis neon): sisa/ring/residu kontur membaca garisnya
            // sebagai kegagalan, gain sisa robust tidak (bersih
            // <=0,023, sisa sparkle >=0,24, overshoot <=-0,18).
            const bersihRobustCepat = strukturCepat && frameTerbacaCepat > 0 &&
              gainSisaMaksCepat <= 0.1 && gainSisaMinCepat >= -0.15
            const bersihCepat = bersihRobustCepat ||
              (sisaCepat < AMBANG_SKOR_TEMPLATE_WATERMARK && sisaCepat > -25 &&
              residuKuatCepat < 2 &&
              ((ringCepat < AMBANG_RING_OUTLINE_WATERMARK && tepiCepat <= 6) || (tepiCepat <= 6 && intiCepat <= 10)))
            console.warn(`[wm-cepat] geometri Omni ${planCepat.width}@(${planCepat.x},${planCepat.y}) skala=${skalaCepat} sisa=${sisaCepat.toFixed(1)} ring=${ringCepat.toFixed(1)} residuTepi=${tepiCepat.toFixed(1)} residuInti=${intiCepat.toFixed(1)} gainSisa=${Number.isFinite(gainSisaMaksCepat) ? gainSisaMaksCepat.toFixed(3) : '?'} struktur=${strukturCepat} bersih=${bersihCepat}`)
            if (bersihCepat) {
              return {
                buffer: bufferCepat, applied: true, via: 'gemini-exact', terverifikasi: true,
                reason: `geometri Omni dikenal jalur cepat ${planCepat.width}x${planCepat.height} @ (${planCepat.x},${planCepat.y}) skala gain adaptif ${skalaCepat} -> sisa ${sisaCepat.toFixed(0)} ring ${ringCepat.toFixed(0)} residu kontur=false, reverse-alpha+contour per frame (logika menu Watermark Remover)`,
              }
            }
          }
        }
      }
      if (planOmniCepat) {
        console.warn(`[wm-cepat] geometri Omni ${planOmniCepat.width}@(${planOmniCepat.x},${planOmniCepat.y}) tidak lolos bukti/verifikasi — jatuh ke deteksi penuh`)
      }
      const targetSkala = lebarTargetDeteksiSkalaWatermark(info.width, info.height)
      const hasilSampel = await Promise.all(titikSampel.map(async (t) => {
        const rgba = await ambilFrameRgba(inFile, t, info)
        if (!rgba) return null
        // Frame >720p sisi pendek: deteksi di skala sisi-pendek-720
        // (portrait 720x1280, landscape 1280x720; terukur 1,1 dtk vs
        // 4,4 dtk frame penuh 1080x1920 per sampel), plan diskalakan
        // naik, di-snap ke katalog bila dekat, dan tetap dinilai skor
        // template di frame PENUH di bawah, jadi plan skala yang
        // meleset tertolak skor, bukan lolos diam-diam. Lebar-720
        // untuk landscape (720x405) membuat exact gagal verifikasi
        // dan pojok ditutup blur (insiden dracin 07:37 WIB).
        let kandidat: FramePlan | null = null
        if (targetSkala) {
          const kecil = turunkanFrame(rgba, info.width, info.height, targetSkala)
          const planKecil = await (deteksiPlanDiWorker(kecil.width, kecil.height, new Uint8Array(kecil.data), true)
            ?? buatPlanDariFrame(kecil.width, kecil.height, new Uint8Array(kecil.data), { framePenuh: true }).catch(() => null))
          if (planKecil) {
            const skala = info.width / kecil.width
            kandidat = snapPlanKeKatalogWatermark(planSkala(
              planKecil,
              Math.round(planKecil.x * skala),
              Math.round(planKecil.y * skala),
              Math.max(8, Math.round(planKecil.width * skala)),
            ), katalogPlan)
          }
        }
        if (!kandidat && !targetSkala) {
          kandidat = await (deteksiPlanDiWorker(info.width, info.height, rgba, true)
            ?? buatPlanDariFrame(info.width, info.height, rgba, { framePenuh: true }).catch(() => null))
          if (kandidat) kandidat = snapPlanKeKatalogWatermark(kandidat, katalogPlan)
        }
        return { t, rgba, kandidat }
      }))
      // Semua sampel skala-turun miss: deteksi frame penuh SATU frame
      // tengah saja (menu), bukan lima — lima deteksi penuh 1080p
      // adalah yang membunuh child di insiden ini. Kandidatnya tetap
      // dinilai lintas semua frame sampel + template search di bawah.
      if (targetSkala && hasilSampel.every((h) => !h?.kandidat)
        && !planGeometriOmniWatermark(info.width, info.height, katalogPlan)) {
        const tengah = hasilSampel[Math.floor(hasilSampel.length / 2)]
        if (tengah) {
          const kandidatPenuh = await (deteksiPlanDiWorker(info.width, info.height, tengah.rgba, true, 12_000)
            ?? buatPlanDariFrame(info.width, info.height, tengah.rgba, { framePenuh: true }).catch(() => null))
          tengah.kandidat = kandidatPenuh ? snapPlanKeKatalogWatermark(kandidatPenuh, katalogPlan) : null
        }
      }
      const frameSampel: { t: number; rgba: Uint8Array }[] = []
      const kandidatMentah: { plan: FramePlan; sumber: string; skorSendiri: number; skorLintas: number }[] = []
      for (const hasil of hasilSampel) {
        if (!hasil) continue
        frameSampel.push({ t: hasil.t, rgba: hasil.rgba })
        if (!hasil.kandidat || hasil.kandidat.alphaGain < 0.4) continue
        kandidatMentah.push({
          plan: hasil.kandidat,
          sumber: 'terdeteksi frame penuh',
          skorSendiri: skorTemplatePlanWatermark(hasil.rgba, info.width, hasil.kandidat),
          skorLintas: 0,
        })
      }
      const skorLintasDari = (planK: FramePlan): number => {
        let total = 0
        let n = 0
        for (const { rgba } of frameSampel) {
          const s = skorTemplatePlanWatermark(rgba, info.width, planK)
          if (Number.isFinite(s)) { total += s; n++ }
        }
        return n ? total / n : -Infinity
      }
      const peringkatkanKandidat = (
        daftar: typeof kandidatMentah,
      ): typeof kandidatMentah => {
        for (const k of daftar) k.skorLintas = skorLintasDari(k.plan)
        const urut = [...daftar].sort((a, b) => b.skorLintas - a.skorLintas)
        const hasil: typeof kandidatMentah = []
        for (const k of urut) {
          const sama = hasil.some((h) =>
            Math.abs(h.plan.x - k.plan.x) <= 6 &&
            Math.abs(h.plan.y - k.plan.y) <= 6 &&
            Math.abs(h.plan.width - k.plan.width) <= 6)
          if (!sama) hasil.push(k)
        }
        return hasil
      }
      let ranked = peringkatkanKandidat(kandidatMentah)
      const kandidatBermakna = kandidatMentah.filter((k) => k.skorSendiri >= AMBANG_SKOR_TEMPLATE_WATERMARK)
      const rentangNilai = (vals: number[]): number => (vals.length ? Math.max(...vals) - Math.min(...vals) : 0)
      // Ambang 32px: jitter detektor antar-sampel pada watermark statis
      // (72 vs 84 vs 68 di tengah yang sama) rentangnya ~13-19px; drift
      // Ken Burns Shorts asli jauh lebih besar dari itu.
      const bergerakTerduga = kandidatBermakna.length >= 2 && (
        rentangNilai(kandidatBermakna.map((k) => k.plan.x)) > 32 ||
        rentangNilai(kandidatBermakna.map((k) => k.plan.y)) > 32 ||
        rentangNilai(kandidatBermakna.map((k) => k.plan.width)) > 32
      )
      if (!bergerakTerduga && (!ranked.length || ranked[0].skorLintas < AMBANG_SKOR_TEMPLATE_WATERMARK)) {
        const tambahan: typeof kandidatMentah = []
        for (const { rgba } of frameSampel.slice(1, 3)) {
          const temuan = cariKandidatTemplateSparkle(rgba, info.width, info.height)
          if (!temuan) continue
          const alphaMap = await resolveAlphaMap(temuan.size, undefined)
          if (!alphaMap || alphaMap.length !== temuan.size * temuan.size) continue
          tambahan.push({
            plan: snapPlanKeKatalogWatermark(
              { x: temuan.x, y: temuan.y, width: temuan.size, height: temuan.size, alphaMap, alphaGain: 0.85 },
              katalogPlan,
            ),
            sumber: 'template sparkle frame nyata (kandidat detektor skor rendah)',
            skorSendiri: temuan.skor,
            skorLintas: 0,
          })
        }
        if (tambahan.length) ranked = peringkatkanKandidat([...ranked, ...tambahan])
      }
      let geometriOmniDikenal = false
      if (!bergerakTerduga && (!ranked.length || ranked[0].skorLintas < AMBANG_SKOR_TEMPLATE_WATERMARK)) {
        const planOmni = planGeometriOmniWatermark(info.width, info.height, katalogPlan)
        if (planOmni) {
          const gainEstimasi = frameSampel
            .map((f) => estimasiGainAdaptifFrameWatermark(f.rgba, info.width, planOmni))
            .filter((g): g is number => g !== null)
          const gainMedianOmni = gainEstimasi.length
            ? [...gainEstimasi].sort((a, b) => a - b)[Math.floor(gainEstimasi.length / 2)]
            : 0
          if (gainEstimasi.length >= 3 && gainMedianOmni >= 0.3) {
            geometriOmniDikenal = true
            ranked = peringkatkanKandidat([{
              plan: { ...planOmni, alphaGain: gainMedianOmni },
              sumber: 'geometri Omni dikenal (deteksi miss/skor rendah)',
              skorSendiri: AMBANG_SKOR_TEMPLATE_WATERMARK,
              skorLintas: 0,
            }, ...ranked])
            console.warn(`[wm-refine] geometri Omni dikenal ${planOmni.width}@(${planOmni.x},${planOmni.y}) gainMedianEstimasi=${gainMedianOmni.toFixed(2)} dari ${gainEstimasi.length} sampel`)
          }
        }
      }
      if (bergerakTerduga || !ranked.length || (!geometriOmniDikenal && ranked[0].skorLintas < AMBANG_SKOR_TEMPLATE_WATERMARK)) {
        const hasilBergerak = await bersihkanGeminiKhususBergerak(inFile, outFile, info, dir, !!opts?.normalisasiAudio)
        if (hasilBergerak.terverifikasi) return hasilBergerak
        const fileEngineGerak = path.join(dir, 'gemini-engine-bergerak.mp4')
        const engineBufferGerak = info.duration * (info.fps || 25) <= 900
          ? await bersihkanDenganEngineResmi(inFile, fileEngineGerak, info, Math.min(sisaBudgetChild(), 30_000)).catch(() => null)
          : null
        if (engineBufferGerak && sisaBudgetChild() > 3_000) {
          const bukti = await verifikasiFrameHasilEngine(
            fileEngineGerak, info, titikSampel, katalogPlan ? [katalogPlan] : [], true,
          )
          if (bukti.ok) {
            return {
              buffer: engineBufferGerak, applied: true, via: 'gemini-exact',
              reason: `engine resmi menu Watermark Remover (bundle pilio + FDnCNN) sesudah jalur bergerak lokal tidak terverifikasi; ${bukti.detail}`,
              terverifikasi: true,
            }
          }
          console.warn(`[wm-engine] hasil engine bergerak tidak terbukti bersih (${bukti.detail}) — tidak diklaim terverifikasi`)
        }
        return hasilBergerak
      }
      // Lintasan statis: coba geometri terbaik dulu; gagal verifikasi ->
      // geometri berikutnya dari buffer ASLI (bukan menimpa hasil gagal,
      // yang justru menumpuk artefak diamond).
      // Refine geometri+gain plan terbaik via simulasi residu pada
      // frame sampel (plan 72 kekecilan dari sparkle 76 menyisakan
      // sisa 18 = ambang, insiden Scene 3 28 Des 2026 16:32 WIB).
      // Retry 16:47 sesudah refine 012a5c0 gagal angka IDENTIK: biaya
      // simulasi frame nyata tetap memenangkan 72, satu encode geometri
      // terpilih mengulang kegagalan sama. Sekarang encode pertama gagal
      // verifikasi -> encode KEDUA geometri refine berbeda ukuran
      // (76/80) dari buffer asli, hanya bila budget child cukup
      // (encode strip ~12 detik; finalisasi tetap <=60 detik, gerbang
      // verifikasi utuh, tidak dilonggarkan).
      // Gain plan awal = median gain sampel geometri yang sama, bukan
      // gain sampel pertama: detektor job #2385 memberi 0,40-0,60
      // antar-sampel dan ranked[0] membawa 0,44, sehingga kandidat
      // refine tidak pernah mencapai gain bersih 0,55-0,60.
      const gainSampelSama = kandidatMentah
        .filter((k) => Math.abs(k.plan.x - ranked[0].plan.x) <= 6 &&
          Math.abs(k.plan.y - ranked[0].plan.y) <= 6 &&
          Math.abs(k.plan.width - ranked[0].plan.width) <= 6)
        .map((k) => k.plan.alphaGain)
        .sort((a, b) => a - b)
      const gainMedian = gainSampelSama.length
        ? gainSampelSama[Math.floor(gainSampelSama.length / 2)]
        : ranked[0].plan.alphaGain
      // Blur residual lembut yang sama seperti jalur cepat Omni:
      // outline tipis sesudah reverse-alpha dihapus bermasker-alpha
      // (radius 3 campuran 0,7) supaya rapi di mata, bukan hanya
      // lolos skor. Kandidat refine mewarisinya lewat planSkala.
      const planAwalTerdeteksi = {
        ...ranked[0].plan, alphaGain: gainMedian,
        blurResidual: true,
        blurResidualRadius: ranked[0].plan.blurResidualRadius ?? 3,
        blurResidualMix: ranked[0].plan.blurResidualMix ?? 0.7,
      }
      // Katalog hanya ikut verifikasi bila geometrinya dekat plan
      // terdeteksi atau skor mentahnya lintas sampel memang seperti
      // watermark. Job #2385: sparkle nyata 48@(576,1136), katalog
      // 48@(640,1200) skor mentah lintas -1 (bukan watermark) tapi
      // satu frame latar terang memberi skor 20,1 sesudah exact —
      // geometri palsu itu menggagalkan hasil yang bersih di
      // geometri nyata dan menjatuhkannya ke blur. Ambang skor
      // tidak dilonggarkan; geometri tanpa bukti watermark mentah
      // tidak dinilai.
      const katalogRelevan = !!katalogPlan && (
        (Math.abs(katalogPlan.x - planAwalTerdeteksi.x) <= 16 &&
          Math.abs(katalogPlan.y - planAwalTerdeteksi.y) <= 16 &&
          Math.abs(katalogPlan.width - planAwalTerdeteksi.width) <= 16) ||
        skorLintasDari(katalogPlan) >= AMBANG_SKOR_TEMPLATE_WATERMARK
      )
      const kandidatRefine = daftarKandidatRefineWatermark(
        planAwalTerdeteksi,
        frameSampel.map((f) => f.rgba),
        info.width,
        info.height,
      )
      const upaya: typeof ranked = []
      const tambahUpaya = (k: (typeof kandidatRefine)[number]) => {
        upaya.push({
          plan: k.plan,
          sumber: `${ranked[0].sumber} refine ${planAwalTerdeteksi.width}->${k.plan.width} biaya ${Number.isFinite(k.biaya) ? k.biaya.toFixed(0) : '?'}`,
          skorSendiri: ranked[0].skorSendiri,
          skorLintas: skorLintasDari(k.plan),
        })
      }
      // Upaya: kandidat biaya terbaik, lalu geometri beda ukuran,
      // lalu sisa kandidat biaya terbaik berikutnya (gain lain ukuran
      // sama). Batch 39 Animasi konten terang: upaya 48/g0,83 sisa 7,8
      // ring 23,4 (nyaris), tetapi kandidat 48/g0,93 berikutnya tidak
      // pernah dicoba karena slot habis oleh ukuran lain yang jauh
      // lebih buruk (44/40 sisa 35-39). Maks 5 upaya, tetap dijaga
      // budget child di loop encode di bawah.
      const MAKS_UPAYA_EXACT = 5
      // Ukuran terdeteksi dicoba PERTAMA: dengan gain adaptif per
      // frame geometri terdeteksi adalah yang benar (batch 39 scene
      // 2/3 simulasi ukuran 48 lolos semua frame), sedangkan biaya
      // simulasi yang didominasi ring tekstur memilih 52/56 lebih
      // dulu dan verifikasi skor geometri salah ukuran gagal —
      // 5 encode terbuang ~70 detik lalu jatuh ke blur.
      const kandidatUrut = [...kandidatRefine].sort((a, b) =>
        (a.plan.width === planAwalTerdeteksi.width ? 0 : 1) -
        (b.plan.width === planAwalTerdeteksi.width ? 0 : 1))
      for (const k of kandidatUrut) {
        if (upaya.length && upaya.some((u) => u.plan.width === k.plan.width)) continue
        tambahUpaya(k)
        if (upaya.length >= 3) break
      }
      // Varian skala gain adaptif ukuran terdeteksi: deteksi sampel
      // bisa memberi alphaMap/gainMedian sedikit beda antar-run
      // (batch 39 scene 2 offline sisa 11,6 lolos, di worker sisa
      // 17,9 residuInti 13,8 gagal tipis) — skala 1,1/0,92 menutup
      // selisih itu tanpa geometri salah ukuran. Hanya dicoba bila
      // upaya pertama gagal, jadi jalur sukses tidak melambat.
      if (upaya.length) {
        for (const skala of [1.1, 0.92]) {
          upaya.splice(Math.min(upaya.length, skala > 1 ? 1 : 2), 0, {
            plan: { ...upaya[0].plan, gainAdaptifSkala: skala },
            sumber: `${upaya[0].sumber} skalaGainAdaptif ${skala}`,
            skorSendiri: upaya[0].skorSendiri,
            skorLintas: upaya[0].skorLintas,
          })
        }
      }
      for (const k of kandidatUrut) {
        if (upaya.length >= MAKS_UPAYA_EXACT) break
        if (upaya.some((u) => u.plan.width === k.plan.width && Math.abs(u.plan.alphaGain - k.plan.alphaGain) < 0.01)) continue
        tambahUpaya(k)
      }
      upaya.length = Math.min(upaya.length, MAKS_UPAYA_EXACT)
      console.warn(`[wm-refine] plan terdeteksi ${planAwalTerdeteksi.width}@(${planAwalTerdeteksi.x},${planAwalTerdeteksi.y}) gainMedian=${gainMedian.toFixed(2)} katalogRelevan=${katalogRelevan} kandidat ${kandidatRefine.slice(0, 4).map((k) => `${k.plan.width}/g${k.plan.alphaGain.toFixed(2)}/b${Number.isFinite(k.biaya) ? k.biaya.toFixed(0) : '?'}`).join(' ')} upaya ${upaya.map((u) => `${u.plan.width}/g${u.plan.alphaGain.toFixed(2)}`).join(',')}`)
      let bufferTerbaik: Buffer | null = null
      let reasonTerbaik = ''
      for (let i = 0; i < upaya.length; i++) {
        // Encode kedua hanya bila budget child masih cukup untuk satu
        // encode strip + verifikasi; kalau tidak, hasil pertama yang
        // tak terverifikasi dikembalikan jujur di bawah (bukan digantung
        // sampai child dibunuh SIGKILL).
        if (i > 0 && sisaBudgetChild() < 16_000) break
        const upayaIni = upaya[i]
        const planK = upayaIni.plan
        const outUpaya = i === 0 ? outFile : path.join(dir, `gemini-upaya${i}.mp4`)
        await prosesExactStrip(inFile, outUpaya, info, planK, !!opts?.normalisasiAudio)
        const buffer = await fs.promises.readFile(outUpaya)
        if (!buffer.length) throw new Error('Hasil pembersihan exact khusus Gemini kosong')
        // Bukti hasil multi-geometri: skor sisa dihitung untuk SEMUA
        // kandidat terbaik + katalog pada frame hasil — sparkle yang
        // lolos karena plan terpilih terlalu besar/kecil tetap tertangkap
        // geometri lain. Sisa kontur gelap diperiksa dengan contour
        // repair pada salinan frame hasil.
        let skorSisa = -Infinity
        let ringTerburuk = -Infinity
        let residuTepiTerburuk = 0
        let residuIntiTerburuk = 0
        let sampelResiduKuat = 0
        let gainSisaMaks = -Infinity
        let gainSisaMin = Infinity
        let strukturUpaya = false
        let frameTerbacaUpaya = 0
        const frameHasil = await Promise.all(
          titikVerifikasi.map((t) => ambilFrameRgba(outUpaya, t, info)),
        )
        for (const rgbaHasil of frameHasil) {
          if (!rgbaHasil) continue
          frameTerbacaUpaya++
          const gainSisaUpaya = skorGainSisaRobustWatermark(rgbaHasil, info.width, planK)
          if (gainSisaUpaya) {
            gainSisaMaks = Math.max(gainSisaMaks, gainSisaUpaya.gain)
            gainSisaMin = Math.min(gainSisaMin, gainSisaUpaya.gain)
            if (gainSisaUpaya.outlierPositif > AMBANG_OUTLIER_STRUKTUR_WATERMARK) strukturUpaya = true
          }
          // Sisa dinilai pada plan encode ini + plan terdeteksi awal +
          // katalog: crescent sparkle yang lolos geometri terpilih tetap
          // tertangkap geometri awal/katalog, tanpa menghukum encode
          // pertama atas skor geometri kedua yang belum dicoba.
          for (const candPlan of [planK, planAwalTerdeteksi]) {
            skorSisa = Math.max(skorSisa, skorTemplatePlanWatermark(rgbaHasil, info.width, candPlan))
          }
          ringTerburuk = Math.max(ringTerburuk, skorOutlineRingPlanWatermark(rgbaHasil, info.width, info.height, planK))
          const residuOutline = skorResiduOutlineWatermark(rgbaHasil, info.width, info.height, planK)
          residuTepiTerburuk = Math.max(residuTepiTerburuk, Math.abs(residuOutline.tepi))
          residuIntiTerburuk = Math.max(residuIntiTerburuk, Math.abs(residuOutline.inti))
          if (katalogPlan && katalogRelevan) {
            skorSisa = Math.max(skorSisa, skorTemplatePlanWatermark(rgbaHasil, info.width, katalogPlan))
          }
          // Residu kontur hanya material bila repair benar-benar mengubah
          // piksel ROI secara berarti di sampel itu; repair pada tekstur
          // latar sesudah encode (meanDelta kecil) bukan bukti outline.
          const salinanHasil = new Uint8Array(rgbaHasil)
          if (repairContourPadaFrame(salinanHasil, info.width, planK)) {
            let deltaSum = 0
            const { x: rx, y: ry, width: rw, height: rh } = planK
            for (let py = ry; py < ry + rh; py++) {
              for (let px = rx; px < rx + rw; px++) {
                const idx = (py * info.width + px) * 4
                deltaSum += Math.abs(salinanHasil[idx] - rgbaHasil[idx]) +
                  Math.abs(salinanHasil[idx + 1] - rgbaHasil[idx + 1]) +
                  Math.abs(salinanHasil[idx + 2] - rgbaHasil[idx + 2])
              }
            }
            if (deltaSum / (rw * rh * 3) >= 1.2) sampelResiduKuat++
          }
        }
        const residuKontur = sampelResiduKuat >= 2
        const reason = `plan ${upayaIni.sumber} ${planK.width}x${planK.height} @ (${planK.x},${planK.y}) skor lintas ${upayaIni.skorLintas.toFixed(0)} -> sisa ${Number.isFinite(skorSisa) ? skorSisa.toFixed(0) : '?'} ring ${Number.isFinite(ringTerburuk) ? ringTerburuk.toFixed(0) : '?'} residu kontur=${residuKontur}, reverse-alpha+contour per frame (logika menu Watermark Remover)`
        // Landscape: outline diamond sisa jauh lebih terlihat di latar
        // terang/ratas (lantai) — ambang ring diketatkan; gagal di sini
        // jatuh ke blur seam di bawah, bukan lolos sebagai exact.
        const ambangRing = info.width > info.height ? 12 : AMBANG_RING_OUTLINE_WATERMARK
        // Ring global salah positif pada latar bergradien (batu putih
        // dalam ROI vs alga gelap luar, batch 39 scene 3 ring 31-39
        // padahal exact bersih): residu outline terhadap prediksi
        // latar eksterior membuktikan tidak ada outline diamond
        // tanpa melonggarkan ambang sisa/residu kontur. Landscape
        // tetap ring ketat saja.
        const outlineTerbuktiBersih = (ringTerburuk < ambangRing && residuTepiTerburuk <= 6) ||
          (info.width <= info.height && residuTepiTerburuk <= 6 && residuIntiTerburuk <= 10)
        // Bukti robust khusus struktur terang (garis neon) seperti
        // jalur cepat: metrik rata-rata salah positif pada garisnya.
        const bersihRobustUpaya = strukturUpaya && frameTerbacaUpaya > 0 &&
          gainSisaMaks <= 0.1 && gainSisaMin >= -0.15
        const bersihTerbukti = (geometriOmniDikenal || upayaIni.skorLintas >= AMBANG_SKOR_TEMPLATE_WATERMARK) &&
          (bersihRobustUpaya ||
            (skorSisa < AMBANG_SKOR_TEMPLATE_WATERMARK && skorSisa > -25 && !residuKontur &&
            outlineTerbuktiBersih))
        console.warn(`[wm-verifikasi] upaya ${i + 1} ${planK.width}@(${planK.x},${planK.y}) g=${planK.alphaGain.toFixed(2)} sisa=${Number.isFinite(skorSisa) ? skorSisa.toFixed(1) : '?'} ring=${Number.isFinite(ringTerburuk) ? ringTerburuk.toFixed(1) : '?'} residuTepi=${residuTepiTerburuk.toFixed(1)} residuInti=${residuIntiTerburuk.toFixed(1)} residuKontur=${residuKontur} gainSisa=${Number.isFinite(gainSisaMaks) ? gainSisaMaks.toFixed(3) : '?'} struktur=${strukturUpaya} bersih=${bersihTerbukti}`)
        if (bersihTerbukti) {
          return { buffer, applied: true, via: 'gemini-exact', reason, terverifikasi: true }
        }
        if (!bufferTerbaik) { bufferTerbaik = buffer; reasonTerbaik = reason }
      }
      // Semua geometri statis gagal verifikasi: coba engine resmi menu
      // Watermark Remover (bundle pilio + FDnCNN via Chromium) — jalur
      // yang terbukti bersih untuk Omni 1.2 di semua orientasi. Dibatasi
      // maks ~900 frame (di atas itu waktu engine tidak sebanding dan
      // jalur lokal/di bawah yang menangani). Gagal/tidak ada browser →
      // lanjut fallback lokal di bawah. Budget engine dibatasi 30 detik
      // (target finalisasi total <60 detik): di browser pengguna menu
      // remover engine ini cepat, tapi di server headless terukur
      // menggantung >180 detik (30 Des 2026), jadi engine tidak boleh
      // menahan finalisasi menit-menitan.
      const fileEngine = path.join(dir, 'gemini-engine.mp4')
      const engineBuffer = info.duration * (info.fps || 25) <= 900
        ? await bersihkanDenganEngineResmi(inFile, fileEngine, info, Math.min(sisaBudgetChild(), 30_000)).catch(() => null)
        : null
      if (engineBuffer && sisaBudgetChild() > 3_000) {
        const bukti = await verifikasiFrameHasilEngine(
          fileEngine, info, titikSampel,
          [...upaya.map((u) => u.plan), ...(katalogPlan && katalogRelevan ? [katalogPlan] : [])],
          false,
        )
        if (bukti.ok) {
          return {
            buffer: engineBuffer, applied: true, via: 'gemini-exact',
            reason: `engine resmi menu Watermark Remover (bundle pilio + FDnCNN) sesudah exact lokal gagal verifikasi; ${bukti.detail}`,
            terverifikasi: true,
          }
        }
        console.warn(`[wm-engine] hasil engine tidak terbukti bersih (${bukti.detail}) — tidak diklaim terverifikasi`)
      }
      // Kemungkinan besar watermark bergerak yang salah terklasifikasi
      // statis (detektor tidak konsisten antar-sampel pada latar ramai).
      // Coba lintasan bergerak dari buffer asli sebelum menyerah dengan
      // hasil tak terverifikasi. Landscape dilewati: watermark Omni
      // selalu statis, dan verifikasi bergerak berbasis skor tidak
      // melihat outline ring seperti di atas.
      // Fallback lintasan bergerak sesudah statis gagal DIHAPUS (#2167):
      // encode penuh kedua yang membuat finalisasi menit-menitan.
      // Hasil terbaik tak terverifikasi dikembalikan jujur di bawah.
      // Landscape: detektor exact terbukti tidak reliabel (hanya 1/5
      // sampel terdeteksi pada frame mentah 1920x1080, plan meleset
      // menyisakan crescent/outline — insiden batch Dracin landscape
      // live). Seperti menu Watermark Remover, tutup bintang dengan
      // blur katalog lebar dan tandai seam-area jujur (bukan bersih),
      // alih-alih menyerahkan hasil exact setengah jadi.
      if (true) {
        const outBlur = path.join(dir, 'gemini-landscape-blur.mp4')
        // Geometri sparkle dikenal: blur sekecil area sparkle +
        // feather semua sisi, bukan kotak lebar sampai tepi frame
        // yang menyisakan blob besar. Landscape plan terdeteksi
        // kurang reliabel, jadi tetap blur lebar katalog di sana.
        const regionFallback = info.width <= info.height
          ? regionBlurSparkleWatermark(info.width, info.height, planAwalTerdeteksi)
          : undefined
        await prosesBlurRegion(inFile, outBlur, info, !!opts?.normalisasiAudio, true, regionFallback)
        const bufferBlur = await fs.promises.readFile(outBlur)
        if (!bufferBlur.length) throw new Error('Hasil blur landscape kosong')
        const reason = `exact tidak terverifikasi sesudah engine resmi, sparkle ditutup blur ${regionFallback ? 'area sparkle' : 'lebar'} seperti menu Watermark Remover; upaya terbaik: ${reasonTerbaik}`
        return {
          buffer: bufferBlur, applied: true, via: 'seam-area', reason,
          terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reason),
        }
      }
      return {
        buffer: bufferTerbaik as Buffer, applied: true, via: 'gemini-exact', reason: reasonTerbaik,
        terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reasonTerbaik),
      }
    }

    if (opts?.bergerak) {
      let sampel = await sampelPlanBergerak(inFile, info)
      if (sampel.length) {
        // Maks 3 lintasan exact: deteksi jauh dari posisi katalog (watermark
        // ter-pan jauh) kadang meleset sebagian; sisa yang masih
        // terdeteksi pada hasil lintasan pertama dibersihkan lagi.
        // Frame bersih tidak menghasilkan plan, jadi lintasan kedua
        // hanya jalan bila watermark memang masih ada.
        let sumber = inFile
        let totalSampel = 0
        // Lintasan ulang hanya bila sisa persisten (>=2 sampel): satu
        // sampel terisolasi adalah false-positive outline hasil exact,
        // dan menerapkannya ke semua frame justru menggelapkan pojok.
        for (let lintasan = 1; lintasan <= 3 && sampel.length && (lintasan === 1 || sampel.length >= 2); lintasan++) {
          totalSampel += sampel.length
          const tujuan = lintasan === 1 ? outFile : path.join(dir, `out${lintasan}.mp4`)
          await prosesExact(
            sumber, tujuan, info,
            (_i, detik) => planWatermarkPadaWaktu(sampel, detik),
            !!opts?.normalisasiAudio,
          )
          sumber = tujuan
          if (lintasan < 3) sampel = await sampelPlanBergerak(sumber, info)
        }
        // Verifikasi akhir (sampel renggang maks 12 titik): sisa watermark
        // persisten (>=2 sampel; watermark asli ada sepanjang video, satu
        // sampel terisolasi di tepi frame adalah false-positive detektor
        // pada outline hasil exact) TIDAK boleh lolos sebagai "bersih" —
        // pojok kanan-bawah ditutup blur lebar dari hasil exact terakhir,
        // dan jalurnya dicatat jujur sebagai seam-area, bukan gemini-exact.
        const sisa = await sampelPlanBergerak(sumber, info, 12)
        if (sisa.length >= 2) {
          const tujuanBlur = path.join(dir, 'out-blur.mp4')
          await prosesBlurRegion(sumber, tujuanBlur, info, !!opts?.normalisasiAudio, true)
          const bufferBlur = await fs.promises.readFile(tujuanBlur)
          if (!bufferBlur.length) throw new Error('Hasil pembersihan blur verifikasi kosong')
          return {
            buffer: bufferBlur,
            applied: true,
            via: 'seam-area',
            reason: `sisa watermark terdeteksi di ${sisa.length} sampel verifikasi akhir, pojok ditutup blur lebar`,
          }
        }
        const buffer = await fs.promises.readFile(sumber)
        if (!buffer.length) throw new Error('Hasil pembersihan exact bergerak kosong')
        return { buffer, applied: true, via: 'gemini-exact', reason: `${totalSampel} sampel plan, verifikasi akhir bersih` }
      }
      await prosesBlurRegion(inFile, outFile, info, !!opts?.normalisasiAudio, true)
      const buffer = await fs.promises.readFile(outFile)
      if (!buffer.length) throw new Error('Hasil pembersihan blur kosong')
      return { buffer, applied: true, via: 'seam-area', reason: 'exact bergerak tidak terdeteksi, pojok ditutup blur lebar' }
    }

    // Sampling: awal, tengah, dan dekat akhir — watermark Gemini selalu ada
    // sepanjang video, jadi salah satu titik pasti kena.
    const titik = [0, info.duration ? info.duration / 2 : 0]
    if (info.duration > 2) titik.push(info.duration - 0.5)
    let plan: FramePlan | null = null
    for (const t of [...new Set(titik.map((x) => Math.round(x * 10) / 10))]) {
      const frame = await ambilFrameRgba(inFile, t, info)
      if (!frame) continue
      plan = await buatPlanDariFrame(info.width, info.height, frame)
      if (plan) break
    }

    if (plan) {
      await prosesExact(inFile, outFile, info, plan, !!opts?.normalisasiAudio)
      const buffer = await fs.promises.readFile(outFile)
      if (!buffer.length) throw new Error('Hasil pembersihan exact kosong')
      return { buffer, applied: true, via: 'gemini-exact' }
    }

    await prosesBlurRegion(inFile, outFile, info, !!opts?.normalisasiAudio)
    const buffer = await fs.promises.readFile(outFile)
    if (!buffer.length) throw new Error('Hasil pembersihan blur kosong')
    return { buffer, applied: true, via: 'seam-area' }
  } catch (e: any) {
    const reason = String(e?.message || e).slice(0, 300)
    return {
      buffer: input,
      applied: false,
      via: 'none',
      reason,
      ...(opts?.geminiKhusus
        ? { terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(`pembersih khusus Gemini gagal: ${reason.slice(0, 160)}`) }
        : {}),
    }
  } finally {
    await tutupPoolDetektorWatermark()
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

/**
 * Pembersih berjalan di CHILD PROCESS, bukan di proses API.
 *
 * Alasan (insiden 27 Des 2026): detektor sinkron + pipe rawvideo per frame
 * + buffer video utuh di proses API membuat event loop terblokir —
 * /api/health/live yang trivial butuh 3-15 detik dan tahap simpan Omni
 * molor sampai >6 menit, padahal encode-nya sendiri hitungan detik.
 * Child process memisahkan CPU, memori (PM2 max_memory_restart 512M
 * hanya menghitung proses API), dan GC dari jalur request.
 *
 * Kontrak gagal tetap sama: child gagal/timeout -> buffer asli dengan
 * applied=false, video yang sudah dibayar tidak pernah hilang.
 * Matikan dengan WM_CHILD_PROCESS=0 (mis. debugging lokal).
 */
const WM_CHILD_AKTIF = process.env.WM_CHILD_PROCESS !== '0' && process.env.WM_IN_CHILD !== '1'
const WM_CHILD_MAKS = (() => {
  const n = Number(process.env.WM_CHILD_CONCURRENCY)
  // Server produksi sekarang 15 vCPU (sebelumnya 2 vCPU): cap 3
  // membuat batch Dracin 6 scene antre slot >300 detik dan scene
  // menyerah applied=false (batch 40 finishing ulang 30 Des 2026),
  // padahal CPU bebas. Cap 6 sejajar pool 6 lane; encode x264
  // dibatasi 2 thread per child supaya 6 child tidak oversubscribe.
  return Number.isFinite(n) && n > 0 ? Math.min(6, Math.max(1, Math.floor(n))) : 6
})()
let wmChildBerjalan = 0
const wmChildAntre: (() => boolean)[] = []

async function ambilSlotChild(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false
  if (wmChildBerjalan < WM_CHILD_MAKS) {
    wmChildBerjalan++
    return true
  }
  // Antre slot TIDAK boleh tanpa batas (#2167): lewat batas, menyerah
  // jujur (applied=false) supaya finalisasi terminal, bukan menggantung.
  const dapat = await new Promise<boolean>((resolve) => {
    let masihMenunggu = true
    const timer = setTimeout(() => { masihMenunggu = false; resolve(false) }, WM_CHILD_SLOT_WAIT_MS)
    const onAbort = () => { masihMenunggu = false; clearTimeout(timer); resolve(false) }
    signal?.addEventListener('abort', onAbort, { once: true })
    wmChildAntre.push(() => {
      if (!masihMenunggu) return false
      masihMenunggu = false
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
      return true
    })
  })
  if (!dapat) return false
  wmChildBerjalan++
  return true
}

function lepasSlotChild(): void {
  wmChildBerjalan--
  // Lewati penunggu yang sudah timeout supaya slot tidak hilang.
  while (wmChildAntre.length && !wmChildAntre.shift()!()) { /* penunggu basi */ }
}

interface HasilChildWatermark {
  applied: boolean
  via: WatermarkVia
  reason?: string
  terverifikasi?: boolean
  peringatan?: string
}

async function cleanVideoWatermarkChild(
  input: Buffer,
  opts?: OpsiBersihWatermark,
): Promise<CleanVideoResult> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkx-wm-child-'))
  const inFile = path.join(dir, 'in.mp4')
  const outFile = path.join(dir, 'out.mp4')
  try {
    fs.writeFileSync(inFile, input)
    const childScript = path.join(path.dirname(new URL(import.meta.url).pathname), 'watermarkCleanerChild.ts')
    if (!fs.existsSync(childScript)) throw new Error('script child pembersih tidak ditemukan')
    const meta = await new Promise<HasilChildWatermark>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', childScript, inFile, outFile, JSON.stringify(opts ?? {})],
        {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, WM_IN_CHILD: '1' },
          // Grup proses sendiri: abort/timeout membunuh child BESERTA
          // ffmpeg cucunya, bukan meninggalkan proses yatim.
          detached: true,
        },
      )
      let stdout = ''
      let stderr = ''
      // Batas proses FFmpeg di dalam child 10 menit per tahap; beri
      // margin untuk sampling + lintasan ulang geminiKhusus.
      const bunuhChild = () => {
        try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* sudah mati */ } }
      }
      const timer = setTimeout(bunuhChild, opts?.geminiKhusus ? WM_CHILD_TIMEOUT_MS : BATAS_PROSES_MS * 3)
      const onAbort = () => bunuhChild()
      if (opts?.signal?.aborted) bunuhChild()
      else opts?.signal?.addEventListener('abort', onAbort, { once: true })
      child.stdout.on('data', (d) => { stdout += d.toString() })
      // Log diagnostik cleaner ([wm-refine]/[wm-verifikasi]/[wm-engine])
      // hidup di stderr child; tanpa diteruskan, kegagalan exact di
      // Animasi/Dracin tidak bisa dibedah dari log worker (batch 39:
      // 3 scene blur tanpa satu pun skor upaya tercatat).
      let sisaBarisStderr = ''
      child.stderr.on('data', (d) => {
        const teks = d.toString()
        stderr = (stderr + teks).slice(-2000)
        const baris = (sisaBarisStderr + teks).split('\n')
        sisaBarisStderr = baris.pop() || ''
        for (const b of baris) {
          if (b.includes('[wm-')) console.warn(b.trim())
        }
      })
      child.on('error', (e) => { clearTimeout(timer); opts?.signal?.removeEventListener('abort', onAbort); reject(e) })
      child.on('close', (code, signal) => {
        clearTimeout(timer)
        opts?.signal?.removeEventListener('abort', onAbort)
        const barisTerakhir = stdout.trim().split('\n').filter(Boolean).pop() || ''
        try {
          resolve(JSON.parse(barisTerakhir) as HasilChildWatermark)
        } catch {
          // code null = dibunuh sinyal (timeout SIGKILL di atas);
          // sebut sinyalnya supaya insiden tidak terbaca "keluar null".
          reject(new Error(`child pembersih keluar ${code ?? signal ?? 'tanpa kode'}${signal ? ' (timeout/batas child)' : ''}: ${stderr.slice(-300) || barisTerakhir.slice(-200)}`))
        }
      })
    })
    if (!meta.applied) {
      return {
        buffer: input,
        applied: false,
        via: meta.via || 'none',
        reason: meta.reason,
        ...(meta.terverifikasi !== undefined ? { terverifikasi: meta.terverifikasi } : {}),
        ...(meta.peringatan ? { peringatan: meta.peringatan } : {}),
      }
    }
    const buffer = fs.readFileSync(outFile)
    if (!buffer.length) throw new Error('Hasil pembersihan child kosong')
    return {
      buffer,
      applied: true,
      via: meta.via,
      reason: meta.reason,
      ...(meta.terverifikasi !== undefined ? { terverifikasi: meta.terverifikasi } : {}),
      ...(meta.peringatan ? { peringatan: meta.peringatan } : {}),
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export async function cleanVideoWatermark(
  input: Buffer,
  opts?: OpsiBersihWatermark,
): Promise<CleanVideoResult> {
  if (opts?.signal?.aborted) {
    const reason = 'pembersihan watermark dibatalkan (deadline finalisasi habis)'
    return { buffer: input, applied: false, via: 'none', reason,
      ...(opts?.geminiKhusus ? { terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reason) } : {}) }
  }
  if (!WM_CHILD_AKTIF) return cleanVideoWatermarkInternal(input, opts)
  if (!(await ambilSlotChild(opts?.signal))) {
    const reason = opts?.signal?.aborted
      ? 'pembersihan watermark dibatalkan (deadline finalisasi habis)'
      : `antre slot pembersih penuh >${WM_CHILD_SLOT_WAIT_MS / 1000} detik`
    return { buffer: input, applied: false, via: 'none', reason,
      ...(opts?.geminiKhusus ? { terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reason) } : {}) }
  }
  try {
    return await cleanVideoWatermarkChild(input, opts)
  } catch (e: any) {
    const reason = `child pembersih gagal: ${String(e?.message || e).slice(0, 240)}`
    return {
      buffer: input,
      applied: false,
      via: 'none',
      reason,
      ...(opts?.geminiKhusus
        ? { terverifikasi: false, peringatan: peringatanWatermarkBelumBersih(reason.slice(0, 160)) }
        : {}),
    }
  } finally {
    lepasSlotChild()
  }
}

/** Dipakai entry child process (watermarkCleanerChild.ts) saja. */
export async function cleanVideoWatermarkDiChild(
  input: Buffer,
  opts?: OpsiBersihWatermark,
): Promise<CleanVideoResult> {
  return cleanVideoWatermarkInternal(input, opts)
}
